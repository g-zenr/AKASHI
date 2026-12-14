package api

import (
	"bufio"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"os"
	"path"
	"strings"
	"time"
	"unicode/utf8"

	"akashi/backend/internal/httpx"
	"akashi/backend/internal/logging"
	"akashi/backend/internal/storage"
	"akashi/backend/internal/store"
)

const maxDocumentBytes = 25 << 20

var documentExtensions = map[string]string{
	".pdf":  "application/pdf",
	".txt":  "text/plain",
	".md":   "text/markdown",
	".csv":  "text/csv",
	".png":  "image/png",
	".jpg":  "image/jpeg",
	".jpeg": "image/jpeg",
	".gif":  "image/gif",
	".webp": "image/webp",
}

type headCapture struct {
	buf []byte
}

func (h *headCapture) Write(p []byte) (int, error) {
	if len(h.buf) < 512 {
		n := 512 - len(h.buf)
		if n > len(p) {
			n = len(p)
		}
		h.buf = append(h.buf, p[:n]...)
	}
	return len(p), nil
}

// sniffDocumentType returns the canonical content type when the sniffed
// bytes match the extension's expected type, else false.
func sniffDocumentType(ext string, head []byte) (string, bool) {
	want, ok := documentExtensions[ext]
	if !ok || len(head) == 0 {
		return "", false
	}
	detected := http.DetectContentType(head)
	switch want {
	case "application/pdf", "image/png", "image/jpeg", "image/gif":
		if detected == want {
			return want, true
		}
	case "image/webp":
		if len(head) >= 12 && string(head[0:4]) == "RIFF" && string(head[8:12]) == "WEBP" {
			return want, true
		}
		if detected == "image/webp" {
			return want, true
		}
	case "text/plain", "text/markdown", "text/csv":
		if strings.HasPrefix(detected, "text/plain") {
			return want, true
		}
	}
	return "", false
}

func isTextFile(f *os.File) (bool, error) {
	if _, err := f.Seek(0, io.SeekStart); err != nil {
		return false, err
	}
	r := bufio.NewReader(f)
	for {
		rn, size, err := r.ReadRune()
		if err == io.EOF {
			return true, nil
		}
		if err != nil {
			return false, err
		}
		if rn == utf8.RuneError && size == 1 {
			return false, nil
		}
		if rn == 0 {
			return false, nil
		}
		if rn < 0x20 && rn != '\t' && rn != '\n' && rn != '\r' && rn != '\f' {
			return false, nil
		}
		if rn == 0x7f {
			return false, nil
		}
	}
}

func sanitizeFilename(name string) string {
	name = strings.ReplaceAll(name, "\\", "/")
	name = path.Base(name)
	var b strings.Builder
	for _, rn := range name {
		if rn < 0x20 || rn == 0x7f || rn == '"' {
			b.WriteByte('_')
		} else {
			b.WriteRune(rn)
		}
	}
	out := strings.TrimSpace(b.String())
	if out == "" || out == "." || out == "/" {
		return "document"
	}
	if len(out) > 255 {
		// Truncate on a rune boundary.
		for len(out) > 255 {
			_, size := utf8.DecodeLastRuneInString(out)
			out = out[:len(out)-size]
		}
	}
	return out
}

func fileTooLarge() *httpx.APIError {
	return &httpx.APIError{Status: 413, Code: "file_too_large", Message: "file exceeds the 25 MiB limit"}
}

func fileTypeNotAllowed() *httpx.APIError {
	return &httpx.APIError{Status: 422, Code: "file_type_not_allowed", Message: "file type is not allowed"}
}

func (s *Server) handleCreateDocument(w http.ResponseWriter, r *http.Request) {
	ct := r.Header.Get("Content-Type")
	if !strings.Contains(ct, "multipart/form-data") {
		// JSON create (uploading placeholder) shares the generic handler.
		s.handleCreateItem(w, r)
		return
	}
	s.uploadDocument(w, r)
}

func (s *Server) cleanupBlob(r *http.Request, wsID, key string) {
	if s.storage == nil || key == "" {
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	if err := s.storage.DeleteObject(ctx, key); err != nil {
		s.log.Warn("document blob cleanup failed; queued for retry", "error", logging.RedactAny(err))
		s.enqueueBlobDelete(r, wsID, key)
	}
}

// enqueueBlobDelete records a blob_delete outbox row (best effort) so the
// worker retries the cleanup with bounded attempts and dead letters.
func (s *Server) enqueueBlobDelete(r *http.Request, wsID, key string) {
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		return
	}
	defer tx.Rollback(r.Context())
	payload := store.EnqueueBlobDeletePayload(wsID, "", key)
	if _, err := tx.Exec(r.Context(),
		`INSERT INTO outbox (workspace_id, kind, payload, state) VALUES ($1,'blob_delete',$2,'pending')`,
		wsID, payload); err != nil {
		s.log.Warn("enqueue blob_delete failed", "error", logging.RedactAny(err))
		return
	}
	_ = tx.Commit(r.Context())
}

func (s *Server) uploadDocument(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	if !validUUID(wsID) {
		httpx.WriteError(w, r, httpx.NotFound("workspace not found"))
		return
	}
	if tx, _, err := s.workspaceTx(r, wsID); err != nil {
		httpx.WriteError(w, r, err)
		return
	} else {
		tx.Rollback(r.Context())
	}
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) || strings.Contains(err.Error(), "request body too large") {
			httpx.WriteError(w, r, fileTooLarge())
			return
		}
		httpx.WriteError(w, r, httpx.Validation("invalid multipart form", nil))
		return
	}
	file, header, err := r.FormFile("file")
	if err != nil {
		httpx.WriteError(w, r, httpx.Validation("file is required", map[string]string{"file": "required"}))
		return
	}
	defer file.Close()
	var _ *multipart.FileHeader = header

	title := strings.TrimSpace(r.FormValue("title"))
	projectID := strings.TrimSpace(r.FormValue("projectId"))
	clientID := strings.TrimSpace(r.FormValue("id"))
	if projectID != "" && !validUUID(projectID) {
		httpx.WriteError(w, r, httpx.Validation("invalid document", map[string]string{"projectId": "must be a uuid"}))
		return
	}
	if clientID != "" && !validUUID(clientID) {
		httpx.WriteError(w, r, httpx.Validation("invalid document", map[string]string{"id": "must be a uuid"}))
		return
	}
	filename := sanitizeFilename(header.Filename)
	ext := strings.ToLower(path.Ext(filename))
	if _, ok := documentExtensions[ext]; !ok {
		httpx.WriteError(w, r, fileTypeNotAllowed())
		return
	}
	if s.storage == nil {
		httpx.WriteError(w, r, storageUnavailable())
		return
	}

	// Spool to a temp file while hashing and capturing the sniff head.
	tmp, err := os.CreateTemp("", "akashi-doc-*")
	if err != nil {
		httpx.WriteError(w, r, httpx.Internal())
		return
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()
	hash := sha256.New()
	head := &headCapture{}
	written, err := io.Copy(io.MultiWriter(tmp, hash, head), io.LimitReader(file, maxDocumentBytes+1))
	if err != nil {
		httpx.WriteError(w, r, httpx.Validation("could not read uploaded file", nil))
		return
	}
	if written > maxDocumentBytes {
		httpx.WriteError(w, r, fileTooLarge())
		return
	}
	if written == 0 {
		httpx.WriteError(w, r, fileTypeNotAllowed())
		return
	}
	contentType, ok := sniffDocumentType(ext, head.buf)
	if !ok {
		httpx.WriteError(w, r, fileTypeNotAllowed())
		return
	}
	if contentType == "text/plain" || contentType == "text/markdown" || contentType == "text/csv" {
		isText, terr := isTextFile(tmp)
		if terr != nil {
			httpx.WriteError(w, r, httpx.Internal())
			return
		}
		if !isText {
			httpx.WriteError(w, r, fileTypeNotAllowed())
			return
		}
	}
	shaHex := hex.EncodeToString(hash.Sum(nil))
	if title == "" {
		title = filename
	}
	for len(title) > 500 {
		_, size := utf8.DecodeLastRuneInString(title)
		title = title[:len(title)-size]
	}

	itemID := clientID
	if itemID == "" {
		itemID = store.NewUUID()
	}
	objectKey := store.DocumentObjectKey(wsID, itemID)

	// If this id already exists, let Apply decide (replay / conflict)
	// without touching the existing blob.
	alreadyExists := false
	if clientID != "" {
		exists, err := s.itemExists(r, wsID, itemID)
		if err != nil {
			httpx.WriteError(w, r, err)
			return
		}
		alreadyExists = exists
	}
	uploaded := false
	if !alreadyExists {
		if _, err := tmp.Seek(0, io.SeekStart); err != nil {
			httpx.WriteError(w, r, httpx.Internal())
			return
		}
		err = s.storage.PutObject(r.Context(), storage.PutInput{
			Key: objectKey, ContentType: contentType, Body: tmp, Size: written,
			SHA256: shaHex, Metadata: map[string]string{"sha256": shaHex},
		})
		if err != nil {
			s.log.Error("document upload to storage failed", "error", logging.RedactAny(err))
			httpx.WriteError(w, r, storageUnavailable())
			return
		}
		uploaded = true
	}

	patch := map[string]any{
		"title":  title,
		"status": "ready",
		"data": map[string]any{
			"filename": filename, "contentType": contentType,
			"size": written, "sha256": shaHex,
		},
	}
	if projectID != "" {
		patch["projectId"] = projectID
	}
	patchB, _ := json.Marshal(patch)
	mutationHdr := r.Header.Get("Idempotency-Key")
	if mutationHdr == "" || len(mutationHdr) > 200 {
		mutationHdr = store.NewUUID()
	}
	mut := store.Mutation{MutationID: mutationHdr, Op: "create", Type: "document", ID: itemID, Patch: patchB, ServerGeneratedID: clientID == ""}
	result, replayed, err := store.Apply(r.Context(), s.pool, userID(r), subject(r), s.cfg.AuthIssuer, wsID, mut)
	if err != nil {
		if uploaded {
			s.cleanupBlob(r, wsID, objectKey)
		}
		s.writeHandlerError(w, r, err)
		return
	}
	resultID := itemID
	var resultMap map[string]any
	if json.Unmarshal(result, &resultMap) == nil {
		if v, ok := resultMap["id"].(string); ok && v != "" {
			resultID = v
		}
	}
	if uploaded && resultID != itemID {
		// Idempotent replay of an earlier upload under a server id:
		// our copy is an orphan.
		s.cleanupBlob(r, wsID, objectKey)
	}
	s.auditEvent(r.Context(), userID(r), subject(r), &wsID, "document.upload", resultID, "ok")
	status := 201
	if replayed {
		status = 200
		w.Header().Set("Idempotency-Replayed", "true")
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_, _ = w.Write(result)
}

func (s *Server) itemExists(r *http.Request, wsID, itemID string) (bool, error) {
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		return false, err
	}
	defer tx.Rollback(r.Context())
	var exists bool
	err = tx.QueryRow(r.Context(), `SELECT EXISTS(SELECT 1 FROM items WHERE workspace_id=$1 AND id=$2)`, wsID, itemID).Scan(&exists)
	return exists, err
}

func (s *Server) handleDownloadDocument(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	id := r.PathValue("id")
	if !validUUID(id) {
		httpx.WriteError(w, r, httpx.NotFound("document not found"))
		return
	}
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	defer tx.Rollback(r.Context())
	q := `SELECT ` + itemColumnsForAlias() + ` FROM items i WHERE i.workspace_id=$1 AND i.type='document' AND i.id=$2 AND i.deleted_at IS NULL`
	it, err := store.ScanItemRow(tx.QueryRow(r.Context(), q, wsID, id))
	if err != nil {
		httpx.WriteError(w, r, httpx.NotFound("document not found"))
		return
	}
	if s.storage == nil {
		httpx.WriteError(w, r, storageUnavailable())
		return
	}
	key := store.DocumentKeyFromItem(it)
	body, info, err := s.storage.GetObject(r.Context(), key)
	if err != nil {
		if storage.IsNotFound(err) {
			httpx.WriteError(w, r, httpx.NotFound("document not found"))
			return
		}
		s.log.Error("document download from storage failed", "error", logging.RedactAny(err))
		httpx.WriteError(w, r, storageUnavailable())
		return
	}
	defer body.Close()
	filename := itemDataString(it, "filename")
	if filename == "" {
		filename = it.Title
	}
	filename = sanitizeFilename(filename)
	filename = strings.Map(func(rn rune) rune {
		if rn > 127 {
			return '_'
		}
		return rn
	}, filename)
	ct := info.ContentType
	if ct == "" {
		ct = itemDataString(it, "contentType")
	}
	allowed := false
	for _, a := range []string{"application/pdf", "text/plain", "text/markdown", "text/csv", "image/png", "image/jpeg", "image/gif", "image/webp"} {
		if ct == a {
			allowed = true
		}
	}
	if !allowed {
		ct = "application/octet-stream"
	}
	s.auditEvent(r.Context(), userID(r), subject(r), &wsID, "document.download", id, "ok")
	w.Header().Set("Content-Type", ct)
	w.Header().Set("Content-Disposition", fmt.Sprintf("attachment; filename=%q", filename))
	w.Header().Set("Cache-Control", "private, no-store")
	if info.Size >= 0 {
		w.Header().Set("Content-Length", fmt.Sprintf("%d", info.Size))
	}
	w.WriteHeader(200)
	if _, err := io.Copy(w, body); err != nil {
		s.log.Warn("document download stream failed", "error", logging.RedactAny(err))
	}
}

func (s *Server) handleFinalizeDocument(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	id := r.PathValue("id")
	if !validUUID(id) {
		httpx.WriteError(w, r, httpx.NotFound("document not found"))
		return
	}
	m, err := readBodyMap(r)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	version := extractVersion(r, m)
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	q := `SELECT ` + itemColumnsForAlias() + ` FROM items i WHERE i.workspace_id=$1 AND i.type='document' AND i.id=$2 AND i.deleted_at IS NULL`
	it, err := store.ScanItemRow(tx.QueryRow(r.Context(), q, wsID, id))
	tx.Rollback(r.Context())
	if err != nil {
		httpx.WriteError(w, r, httpx.NotFound("document not found"))
		return
	}
	if it.Status == "ready" {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(200)
		_, _ = w.Write(it.JSON())
		return
	}
	if it.Status != "uploading" {
		httpx.WriteError(w, r, httpx.Conflict("not_finalizable", "document is not awaiting finalization"))
		return
	}
	if s.storage == nil {
		httpx.WriteError(w, r, storageUnavailable())
		return
	}
	key := store.DocumentKeyFromItem(it)
	body, info, err := s.storage.GetObject(r.Context(), key)
	if err != nil {
		if storage.IsNotFound(err) {
			httpx.WriteError(w, r, &httpx.APIError{Status: 422, Code: "document_incomplete", Message: "document blob has not been uploaded"})
			return
		}
		s.log.Error("document finalize storage read failed", "error", logging.RedactAny(err))
		httpx.WriteError(w, r, storageUnavailable())
		return
	}
	defer body.Close()
	h := sha256.New()
	size, err := io.Copy(h, body)
	if err != nil {
		httpx.WriteError(w, r, storageUnavailable())
		return
	}
	shaHex := hex.EncodeToString(h.Sum(nil))
	ct := info.ContentType
	if ct == "" {
		ct = itemDataString(it, "contentType")
	}
	if want := itemDataString(it, "sha256"); want != "" && want != shaHex {
		s.markDocumentFailed(r, wsID, it, version)
		httpx.WriteError(w, r, &httpx.APIError{Status: 422, Code: "checksum_mismatch", Message: "stored blob checksum does not match"})
		return
	}
	dataPatch := map[string]any{"sha256": shaHex, "size": size, "objectKey": key}
	if ct != "" {
		dataPatch["contentType"] = ct
	}
	if fn := itemDataString(it, "filename"); fn == "" {
		dataPatch["filename"] = sanitizeFilename(it.Title)
	}
	patchB, _ := json.Marshal(map[string]any{"status": "ready", "data": dataPatch})
	baseV := version
	if baseV == nil {
		v := it.Version
		baseV = &v
	}
	mut := store.Mutation{MutationID: mutationID(r, m), Op: "update", Type: "document", ID: id, BaseVersion: baseV, Patch: patchB}
	result, replayed, err := store.Apply(r.Context(), s.pool, userID(r), subject(r), s.cfg.AuthIssuer, wsID, mut)
	if err != nil {
		s.writeHandlerError(w, r, err)
		return
	}
	if replayed {
		w.Header().Set("Idempotency-Replayed", "true")
	}
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(200)
	_, _ = w.Write(result)
}

func (s *Server) markDocumentFailed(r *http.Request, wsID string, it *store.Item, version *int) {
	baseV := version
	if baseV == nil {
		v := it.Version
		baseV = &v
	}
	patchB, _ := json.Marshal(map[string]any{"status": "failed"})
	mut := store.Mutation{MutationID: store.NewUUID(), Op: "update", Type: "document", ID: it.ID, BaseVersion: baseV, Patch: patchB}
	_, _, _ = store.Apply(r.Context(), s.pool, userID(r), subject(r), s.cfg.AuthIssuer, wsID, mut)
}
