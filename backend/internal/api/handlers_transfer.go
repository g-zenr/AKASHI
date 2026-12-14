package api

import (
	"archive/zip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"sort"
	"strings"
	"time"

	"akashi/backend/internal/httpx"
	"akashi/backend/internal/logging"
	"akashi/backend/internal/registry"
	"akashi/backend/internal/storage"
	"akashi/backend/internal/store"
)

const (
	maxImportCompressedBytes   = 100 << 20
	maxImportUncompressedBytes = 512 << 20
	maxImportEntryBytes        = 64 << 20
	maxImportEntries           = 10000
)

type habitLogRow struct {
	HabitID string `json:"habitId"`
	Date    string `json:"date"`
	State   string `json:"state"`
}

type importItemInfo struct {
	version int
	deleted bool
	typ     string
}

type exportManifest struct {
	Version     int               `json:"version"`
	App         string            `json:"app"`
	WorkspaceID string            `json:"workspaceId"`
	ExportedAt  string            `json:"exportedAt"`
	ItemCount   int               `json:"itemCount"`
	LinkCount   int               `json:"linkCount"`
	Checksums   map[string]string `json:"checksums"`
}

func sha256Hex(b []byte) string {
	s := sha256.Sum256(b)
	return hex.EncodeToString(s[:])
}

const maxExportItems = 100000

func (s *Server) handleExport(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		httpx.WriteError(w, r, err)
		return
	}
	// The export is assembled in memory (items/links JSON); refuse
	// workspaces beyond a generous personal-use bound instead of
	// risking an OOM that takes the API down for everyone.
	var itemCount int64
	if err := tx.QueryRow(r.Context(), `SELECT COUNT(*) FROM items WHERE workspace_id=$1`, wsID).Scan(&itemCount); err != nil {
		tx.Rollback(r.Context())
		httpx.WriteError(w, r, err)
		return
	}
	if itemCount > maxExportItems {
		tx.Rollback(r.Context())
		httpx.WriteError(w, r, importErr(422, "export_too_large", "workspace is too large to export in one archive"))
		return
	}
	rows, err := tx.Query(r.Context(), `
		SELECT `+itemColumnsForAlias()+` FROM items i
		WHERE i.workspace_id=$1 ORDER BY i.created_at, i.id`, wsID)
	if err != nil {
		tx.Rollback(r.Context())
		httpx.WriteError(w, r, err)
		return
	}
	var items []*store.Item
	for rows.Next() {
		it, err := store.ScanItemRow(rows)
		if err != nil {
			rows.Close()
			tx.Rollback(r.Context())
			httpx.WriteError(w, r, err)
			return
		}
		items = append(items, it)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		tx.Rollback(r.Context())
		httpx.WriteError(w, r, err)
		return
	}
	linkRows, err := tx.Query(r.Context(),
		`SELECT `+linkColumns+` FROM links WHERE workspace_id=$1 ORDER BY created_at, id`, wsID)
	if err != nil {
		tx.Rollback(r.Context())
		httpx.WriteError(w, r, err)
		return
	}
	var links []*linkRow
	for linkRows.Next() {
		l, err := scanLink(linkRows)
		if err != nil {
			linkRows.Close()
			tx.Rollback(r.Context())
			httpx.WriteError(w, r, err)
			return
		}
		links = append(links, l)
	}
	linkRows.Close()
	var habitLogs []habitLogRow
	hrows, err := tx.Query(r.Context(),
		`SELECT habit_id::text, local_date::text, state FROM habit_logs WHERE workspace_id=$1 ORDER BY local_date, habit_id`, wsID)
	if err == nil {
		for hrows.Next() {
			var h habitLogRow
			if err := hrows.Scan(&h.HabitID, &h.Date, &h.State); err == nil {
				habitLogs = append(habitLogs, h)
			}
		}
		hrows.Close()
	}
	tx.Rollback(r.Context())

	// Build small entries in memory.
	rawItems := make([]json.RawMessage, 0, len(items))
	for _, it := range items {
		rawItems = append(rawItems, it.JSON())
	}
	itemsJSON, _ := json.Marshal(rawItems)
	if links == nil {
		links = []*linkRow{}
	}
	linksJSON, _ := json.Marshal(links)
	var habitLogsJSON []byte
	if len(habitLogs) > 0 {
		habitLogsJSON, _ = json.Marshal(habitLogs)
	}
	notes := map[string][]byte{}
	for _, it := range items {
		if it.Type == "note" {
			content := "# " + it.Title + "\n\n" + it.Body
			if !strings.HasSuffix(content, "\n") {
				content += "\n"
			}
			notes["notes/"+it.ID+".md"] = []byte(content)
		}
	}

	// Spool document blobs to temp files, computing checksums.
	tmpDir, err := os.MkdirTemp("", "akashi-export-*")
	if err != nil {
		httpx.WriteError(w, r, httpx.Internal())
		return
	}
	defer os.RemoveAll(tmpDir)
	type fileEntry struct {
		name   string
		spool  string
		sha    string
		size   int64
		itemID string
	}
	var fileEntries []fileEntry
	for _, it := range items {
		if it.Type != "document" {
			continue
		}
		key := store.DocumentKeyFromItem(it)
		if s.storage == nil {
			if it.Status == "ready" {
				httpx.WriteError(w, r, storageUnavailable())
				return
			}
			continue
		}
		body, _, err := s.storage.GetObject(r.Context(), key)
		if err != nil {
			if storage.IsNotFound(err) {
				if it.Status == "ready" {
					s.log.Error("export document blob missing", "error", logging.RedactAny(err))
					httpx.WriteError(w, r, storageUnavailable())
					return
				}
				continue
			}
			s.log.Error("export document blob read failed", "error", logging.RedactAny(err))
			httpx.WriteError(w, r, storageUnavailable())
			return
		}
		spool, err := os.CreateTemp(tmpDir, "blob-*")
		if err != nil {
			body.Close()
			httpx.WriteError(w, r, httpx.Internal())
			return
		}
		h := sha256.New()
		size, copyErr := io.Copy(io.MultiWriter(spool, h), body)
		body.Close()
		spool.Close()
		if copyErr != nil {
			httpx.WriteError(w, r, storageUnavailable())
			return
		}
		filename := sanitizeFilename(firstNonEmpty(itemDataString(it, "filename"), it.Title))
		entryName := "files/" + it.ID + "-" + filename
		fileEntries = append(fileEntries, fileEntry{
			name: entryName, spool: spool.Name(), sha: hex.EncodeToString(h.Sum(nil)), size: size, itemID: it.ID,
		})
	}

	checksums := map[string]string{
		"items.json": sha256Hex(itemsJSON),
		"links.json": sha256Hex(linksJSON),
	}
	if habitLogsJSON != nil {
		checksums["habit_logs.json"] = sha256Hex(habitLogsJSON)
	}
	for name, content := range notes {
		checksums[name] = sha256Hex(content)
	}
	for _, fe := range fileEntries {
		checksums[fe.name] = fe.sha
	}
	manifest := exportManifest{
		Version: 1, App: "Akashi", WorkspaceID: wsID,
		ExportedAt: time.Now().UTC().Format("2006-01-02T15:04:05Z"),
		ItemCount:  len(items), LinkCount: len(links), Checksums: checksums,
	}
	manifestJSON, _ := json.Marshal(manifest)

	zipTmp, err := os.CreateTemp("", "akashi-export-*.zip")
	if err != nil {
		httpx.WriteError(w, r, httpx.Internal())
		return
	}
	defer os.Remove(zipTmp.Name())
	defer zipTmp.Close()
	zw := zip.NewWriter(zipTmp)
	writeEntry := func(name string, content []byte) error {
		hdr := &zip.FileHeader{Name: name, Method: zip.Deflate}
		hdr.Modified = time.Unix(0, 0).UTC()
		fw, err := zw.CreateHeader(hdr)
		if err != nil {
			return err
		}
		_, err = fw.Write(content)
		return err
	}
	if err := writeEntry("manifest.json", manifestJSON); err != nil {
		httpx.WriteError(w, r, httpx.Internal())
		return
	}
	if err := writeEntry("items.json", itemsJSON); err != nil {
		httpx.WriteError(w, r, httpx.Internal())
		return
	}
	if err := writeEntry("links.json", linksJSON); err != nil {
		httpx.WriteError(w, r, httpx.Internal())
		return
	}
	if habitLogsJSON != nil {
		if err := writeEntry("habit_logs.json", habitLogsJSON); err != nil {
			httpx.WriteError(w, r, httpx.Internal())
			return
		}
	}
	noteNames := make([]string, 0, len(notes))
	for n := range notes {
		noteNames = append(noteNames, n)
	}
	sort.Strings(noteNames)
	for _, n := range noteNames {
		if err := writeEntry(n, notes[n]); err != nil {
			httpx.WriteError(w, r, httpx.Internal())
			return
		}
	}
	for _, fe := range fileEntries {
		hdr := &zip.FileHeader{Name: fe.name, Method: zip.Deflate}
		hdr.Modified = time.Unix(0, 0).UTC()
		fw, err := zw.CreateHeader(hdr)
		if err != nil {
			httpx.WriteError(w, r, httpx.Internal())
			return
		}
		f, err := os.Open(fe.spool)
		if err != nil {
			httpx.WriteError(w, r, httpx.Internal())
			return
		}
		_, copyErr := io.Copy(fw, f)
		f.Close()
		if copyErr != nil {
			httpx.WriteError(w, r, httpx.Internal())
			return
		}
	}
	if err := zw.Close(); err != nil {
		httpx.WriteError(w, r, httpx.Internal())
		return
	}
	info, err := zipTmp.Stat()
	if err != nil {
		httpx.WriteError(w, r, httpx.Internal())
		return
	}
	if _, err := zipTmp.Seek(0, io.SeekStart); err != nil {
		httpx.WriteError(w, r, httpx.Internal())
		return
	}
	s.auditEvent(r.Context(), userID(r), subject(r), &wsID, "workspace.export", wsID, "ok")
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", "attachment; filename=\"akashi-export.zip\"")
	w.Header().Set("Content-Length", fmt.Sprintf("%d", info.Size()))
	w.WriteHeader(200)
	_, _ = io.Copy(w, zipTmp)
}

func firstNonEmpty(a, b string) string {
	if a != "" {
		return a
	}
	return b
}

// --- import ---

var errEntryTooLarge = errors.New("zip entry too large")

type exportedItem struct {
	ID          string                     `json:"id"`
	Type        string                     `json:"type"`
	Title       string                     `json:"title"`
	Body        string                     `json:"body"`
	Data        map[string]json.RawMessage `json:"data"`
	Status      string                     `json:"status"`
	Priority    *int                       `json:"priority"`
	ProjectID   *string                    `json:"projectId"`
	ParentID    *string                    `json:"parentId"`
	StartAt     *string                    `json:"startAt"`
	EndAt       *string                    `json:"endAt"`
	StartDate   *string                    `json:"startDate"`
	DueDate     *string                    `json:"dueDate"`
	AmountMinor *int64                     `json:"amountMinor"`
	Currency    *string                    `json:"currency"`
	Position    *float64                   `json:"position"`
	Pinned      bool                       `json:"pinned"`
	Tags        []string                   `json:"tags"`
	ArchivedAt  *string                    `json:"archivedAt"`
	DeletedAt   *string                    `json:"deletedAt"`
	Version     int                        `json:"version"`
}

type exportedLink struct {
	ID       string  `json:"id"`
	SourceID string  `json:"sourceId"`
	TargetID string  `json:"targetId"`
	Relation string  `json:"relation"`
	Label    *string `json:"label"`
}

func importErr(status int, code, msg string) *httpx.APIError {
	return &httpx.APIError{Status: status, Code: code, Message: msg}
}

func validZipEntryName(name string) bool {
	if name == "" || strings.Contains(name, "\\") || strings.Contains(name, "\x00") {
		return false
	}
	trimmed := strings.TrimSuffix(name, "/")
	if trimmed == "" || strings.HasPrefix(trimmed, "/") {
		return false
	}
	if len(trimmed) >= 2 && trimmed[1] == ':' && isAlphaByte(trimmed[0]) {
		return false
	}
	if path.Clean(trimmed) != trimmed {
		return false
	}
	for _, seg := range strings.Split(trimmed, "/") {
		if seg == "" || seg == ".." || seg == "." {
			return false
		}
	}
	return true
}

func isAlphaByte(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z')
}

func readZipEntry(f *zip.File, limit int64) ([]byte, error) {
	rc, err := f.Open()
	if err != nil {
		return nil, err
	}
	defer rc.Close()
	b, err := io.ReadAll(io.LimitReader(rc, limit+1))
	if err != nil {
		return nil, err
	}
	if int64(len(b)) > limit {
		return nil, errEntryTooLarge
	}
	return b, nil
}

func hashZipEntry(f *zip.File, limit int64) (string, int64, error) {
	rc, err := f.Open()
	if err != nil {
		return "", 0, err
	}
	defer rc.Close()
	h := sha256.New()
	n, err := io.Copy(h, io.LimitReader(rc, limit+1))
	if err != nil {
		return "", 0, err
	}
	if n > limit {
		return "", n, errEntryTooLarge
	}
	return hex.EncodeToString(h.Sum(nil)), n, nil
}

func (s *Server) handleImport(w http.ResponseWriter, r *http.Request) {
	wsID := r.PathValue("ws")
	if !validUUID(wsID) {
		httpx.WriteError(w, r, httpx.NotFound("workspace not found"))
		return
	}
	// Membership first: foreign workspaces are 404 before any parsing.
	if tx, _, err := s.workspaceTx(r, wsID); err != nil {
		httpx.WriteError(w, r, err)
		return
	} else {
		tx.Rollback(r.Context())
	}
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		var maxErr *http.MaxBytesError
		if errors.As(err, &maxErr) || strings.Contains(err.Error(), "request body too large") {
			httpx.WriteError(w, r, importErr(413, "import_too_large", "import file too large"))
			return
		}
		httpx.WriteError(w, r, httpx.Validation("invalid multipart form", nil))
		return
	}
	part, _, err := r.FormFile("file")
	if err != nil {
		httpx.WriteError(w, r, httpx.Validation("file is required", map[string]string{"file": "required"}))
		return
	}
	defer part.Close()
	tmp, err := os.CreateTemp("", "akashi-import-*.zip")
	if err != nil {
		httpx.WriteError(w, r, httpx.Internal())
		return
	}
	defer os.Remove(tmp.Name())
	defer tmp.Close()
	zipHash := sha256.New()
	written, err := io.Copy(io.MultiWriter(tmp, zipHash), io.LimitReader(part, maxImportCompressedBytes+1))
	if err != nil {
		httpx.WriteError(w, r, httpx.Validation("could not read upload", nil))
		return
	}
	if written > maxImportCompressedBytes {
		httpx.WriteError(w, r, importErr(413, "import_too_large", "import file too large"))
		return
	}
	zipFileHash := hex.EncodeToString(zipHash.Sum(nil))
	if _, err := tmp.Seek(0, io.SeekStart); err != nil {
		httpx.WriteError(w, r, httpx.Internal())
		return
	}
	zr, err := zip.NewReader(tmp, written)
	if err != nil {
		httpx.WriteError(w, r, importErr(422, "invalid_export", "file is not a valid zip archive"))
		return
	}
	// Validate names, sizes and bombs before any mutation.
	if len(zr.File) > maxImportEntries {
		httpx.WriteError(w, r, importErr(413, "import_too_large", "too many entries in import archive"))
		return
	}
	entries := map[string]*zip.File{}
	var totalUncompressed uint64
	for _, f := range zr.File {
		if f.FileInfo().IsDir() {
			if !validZipEntryName(f.Name) {
				httpx.WriteError(w, r, importErr(422, "invalid_export", "unsafe entry name in import archive"))
				return
			}
			continue
		}
		if !validZipEntryName(f.Name) {
			httpx.WriteError(w, r, importErr(422, "invalid_export", "unsafe entry name in import archive"))
			return
		}
		if _, dup := entries[f.Name]; dup {
			httpx.WriteError(w, r, importErr(422, "invalid_export", "duplicate entry in import archive"))
			return
		}
		entries[f.Name] = f
		if f.UncompressedSize64 > maxImportEntryBytes {
			httpx.WriteError(w, r, importErr(413, "import_too_large", "entry in import archive too large"))
			return
		}
		totalUncompressed += f.UncompressedSize64
		if totalUncompressed > maxImportUncompressedBytes {
			httpx.WriteError(w, r, importErr(413, "import_too_large", "import archive expands too large"))
			return
		}
		if f.UncompressedSize64 > (1<<20) && f.CompressedSize64 > 0 && f.UncompressedSize64/f.CompressedSize64 > 200 {
			httpx.WriteError(w, r, importErr(413, "import_too_large", "import archive compression ratio too high"))
			return
		}
	}
	manifestFile, ok1 := entries["manifest.json"]
	_, ok2 := entries["items.json"]
	_, ok3 := entries["links.json"]
	if !ok1 || !ok2 || !ok3 {
		httpx.WriteError(w, r, importErr(422, "invalid_export", "import archive is missing required entries"))
		return
	}
	manifestBytes, err := readZipEntry(manifestFile, maxImportEntryBytes)
	if err != nil {
		httpx.WriteError(w, r, importErr(422, "invalid_export", "could not read import manifest"))
		return
	}
	var manifest exportManifest
	if json.Unmarshal(manifestBytes, &manifest) != nil {
		httpx.WriteError(w, r, importErr(422, "invalid_export", "invalid import manifest"))
		return
	}
	if manifest.Version != 1 {
		httpx.WriteError(w, r, importErr(422, "invalid_export", "unsupported export version"))
		return
	}
	if len(manifest.Checksums) == 0 {
		httpx.WriteError(w, r, importErr(422, "checksum_mismatch", "import manifest has no checksums"))
		return
	}
	// Verify checksums for every entry named in the manifest and every
	// non-manifest entry present.
	for name, want := range manifest.Checksums {
		f, present := entries[name]
		if !present {
			httpx.WriteError(w, r, importErr(422, "checksum_mismatch", "import archive is missing a checksummed entry"))
			return
		}
		got, _, herr := hashZipEntry(f, maxImportEntryBytes)
		if herr != nil {
			if errors.Is(herr, errEntryTooLarge) {
				httpx.WriteError(w, r, importErr(413, "import_too_large", "entry in import archive too large"))
				return
			}
			httpx.WriteError(w, r, importErr(422, "invalid_export", "could not read import archive entry"))
			return
		}
		if got != want {
			httpx.WriteError(w, r, importErr(422, "checksum_mismatch", "import archive checksum mismatch"))
			return
		}
	}
	for name := range entries {
		if name == "manifest.json" {
			continue
		}
		if _, present := manifest.Checksums[name]; !present {
			httpx.WriteError(w, r, importErr(422, "checksum_mismatch", "import archive entry has no checksum"))
			return
		}
	}
	itemsBytes, err := readZipEntry(entries["items.json"], maxImportEntryBytes)
	if err != nil {
		httpx.WriteError(w, r, importErr(422, "invalid_export", "could not read items.json"))
		return
	}
	linksBytes, err := readZipEntry(entries["links.json"], maxImportEntryBytes)
	if err != nil {
		httpx.WriteError(w, r, importErr(422, "invalid_export", "could not read links.json"))
		return
	}
	var expItems []exportedItem
	if json.Unmarshal(itemsBytes, &expItems) != nil {
		httpx.WriteError(w, r, importErr(422, "invalid_export", "items.json is malformed"))
		return
	}
	var expLinks []exportedLink
	if json.Unmarshal(linksBytes, &expLinks) != nil {
		httpx.WriteError(w, r, importErr(422, "invalid_export", "links.json is malformed"))
		return
	}
	var expHabitLogs []habitLogRow
	if f, present := entries["habit_logs.json"]; present {
		b, err := readZipEntry(f, maxImportEntryBytes)
		if err != nil || json.Unmarshal(b, &expHabitLogs) != nil {
			httpx.WriteError(w, r, importErr(422, "invalid_export", "habit_logs.json is malformed"))
			return
		}
	}
	// Map document files by item id: files/{uuid}-...
	filesByItem := map[string]string{}
	for name := range entries {
		if !strings.HasPrefix(name, "files/") || len(name) < 43 {
			continue
		}
		rest := strings.TrimPrefix(name, "files/")
		if len(rest) > 36 && rest[36] == '-' && validUUID(rest[:36]) {
			filesByItem[rest[:36]] = name
		}
	}
	itemsHash := sha256Hex(itemsBytes)

	result, httpErr := s.runImport(r, wsID, zipFileHash, itemsHash, expItems, expLinks, expHabitLogs, entries, filesByItem)
	if httpErr != nil {
		httpx.WriteError(w, r, httpErr)
		return
	}
	auditResult := "ok"
	if errs, ok := result["errors"].([]string); ok && len(errs) > 0 {
		auditResult = "partial"
	}
	s.auditEvent(r.Context(), userID(r), subject(r), &wsID, "workspace.import", wsID, auditResult)
	httpx.WriteJSON(w, r, 200, result)
}

func (s *Server) runImport(r *http.Request, wsID, zipFileHash, itemsHash string, expItems []exportedItem, expLinks []exportedLink, expHabitLogs []habitLogRow, entries map[string]*zip.File, filesByItem map[string]string) (map[string]any, *httpx.APIError) {
	ctx := r.Context()
	// Load current target state.
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		if ae, ok := err.(*httpx.APIError); ok {
			return nil, ae
		}
		return nil, httpx.Internal()
	}
	existing := map[string]*importItemInfo{}
	rows, err := tx.Query(ctx, `SELECT id::text, type, version, deleted_at IS NOT NULL FROM items WHERE workspace_id=$1`, wsID)
	if err != nil {
		tx.Rollback(ctx)
		return nil, httpx.Internal()
	}
	for rows.Next() {
		var id, typ string
		var ver int
		var del bool
		if err := rows.Scan(&id, &typ, &ver, &del); err == nil {
			existing[id] = &importItemInfo{version: ver, deleted: del, typ: typ}
		}
	}
	rows.Close()
	tx.Rollback(ctx)

	exportedIDs := map[string]bool{}
	for _, it := range expItems {
		if validUUID(it.ID) {
			exportedIDs[it.ID] = true
		}
	}
	// Target ids: items.id is a global primary key, so source ids
	// cannot be preserved when the source workspace shares this
	// database (and may not even be visible under RLS to the importer).
	// Derive deterministic per-target-workspace ids instead; importing
	// the same archive again finds those ids already present in the
	// target and skips without changes. Items already present under
	// their source id (same-workspace re-import) also skip.
	idMap := map[string]string{}
	mappedTargets := map[string]bool{}
	for id := range exportedIDs {
		det := deterministicImportID(wsID, id)
		if existing[id] != nil {
			idMap[id] = id
		} else {
			idMap[id] = det
		}
		mappedTargets[idMap[id]] = true
	}
	rank := func(typ string) int {
		switch typ {
		case "project":
			return 0
		case "goal":
			return 1
		case "learning":
			return 2
		case "habit":
			return 3
		case "milestone":
			return 11
		case "session":
			return 12
		case "document":
			return 13
		case "task":
			return 10
		case "inbox":
			return 14
		default:
			return 5
		}
	}
	pending := append([]exportedItem{}, expItems...)
	sort.SliceStable(pending, func(i, j int) bool { return rank(pending[i].Type) < rank(pending[j].Type) })

	imported, skipped := 0, 0
	errs := []string{}
	mutationFor := func(kind string, it exportedItem, patchB []byte) string {
		h := sha256.Sum256([]byte(zipFileHash + "|" + itemsHash + "|" + kind + "|" + it.ID + "|" + string(patchB)))
		return "import-" + kind + "-" + hex.EncodeToString(h[:16])
	}

	for pass := 0; pass <= len(pending); pass++ {
		if len(pending) == 0 {
			break
		}
		progress := false
		var nextPending []exportedItem
		for _, it := range pending {
			if !validUUID(it.ID) {
				errs = append(errs, fmt.Sprintf("item %s: invalid id", it.ID))
				progress = true
				continue
			}
			if _, ok := registry.ByType(it.Type); !ok {
				errs = append(errs, fmt.Sprintf("item %s: unknown type %q", it.ID, it.Type))
				progress = true
				continue
			}
			targetID := idMap[it.ID]
			if targetID == "" {
				targetID = it.ID
			}
			if it.ProjectID != nil {
				if mapped, ok := idMap[*it.ProjectID]; ok {
					v := mapped
					it.ProjectID = &v
				}
			}
			if it.ParentID != nil {
				if mapped, ok := idMap[*it.ParentID]; ok {
					v := mapped
					it.ParentID = &v
				}
			}
			// References exported later defer this item to a later pass.
			deferIt := false
			for _, ref := range []string{strVal(it.ProjectID), strVal(it.ParentID)} {
				if ref != "" && mappedTargets[ref] {
					if _, done := existing[ref]; !done {
						deferIt = true
					}
				}
			}
			if info, present := existing[targetID]; present {
				skipped++
				progress = true
				if it.DeletedAt != nil && !info.deleted {
					patchB, _ := json.Marshal(map[string]any{})
					mut := store.Mutation{MutationID: mutationFor("del", it, patchB), Op: "delete", Type: info.typ, ID: targetID, BaseVersion: &info.version, Patch: patchB}
					if _, _, err := store.Apply(ctx, s.pool, userID(r), subject(r), s.cfg.AuthIssuer, wsID, mut); err == nil {
						info.deleted = true
						info.version++
					} else {
						errs = append(errs, fmt.Sprintf("item %s: could not apply exported trash state", it.ID))
					}
				}
				continue
			}
			if deferIt {
				nextPending = append(nextPending, it)
				continue
			}
			progress = true
			// Document blobs first.
			var blobPath string
			blobCleanup := func() {
				if blobPath != "" {
					os.Remove(blobPath)
				}
			}
			if it.Type == "document" {
				entryName, hasFile := filesByItem[it.ID]
				if !hasFile {
					if it.Status == "ready" {
						errs = append(errs, fmt.Sprintf("item %s: document file missing from archive", it.ID))
						continue
					}
				} else {
					if s.storage == nil {
						errs = append(errs, fmt.Sprintf("item %s: document storage unavailable", it.ID))
						continue
					}
					spool, serr := os.CreateTemp("", "akashi-import-blob-*")
					if serr != nil {
						errs = append(errs, fmt.Sprintf("item %s: could not stage document file", it.ID))
						continue
					}
					blobPath = spool.Name()
					h := sha256.New()
					rc, oerr := entries[entryName].Open()
					var copied int64
					if oerr == nil {
						copied, oerr = io.Copy(io.MultiWriter(spool, h), io.LimitReader(rc, maxImportEntryBytes+1))
						rc.Close()
					}
					spool.Close()
					if oerr != nil || copied > maxImportEntryBytes {
						blobCleanup()
						errs = append(errs, fmt.Sprintf("item %s: could not read document file", it.ID))
						continue
					}
					if copied > maxDocumentBytes {
						blobCleanup()
						errs = append(errs, fmt.Sprintf("item %s: document file too large", it.ID))
						continue
					}
					shaHex := hex.EncodeToString(h.Sum(nil))
					if want := dataStrVal(it.Data, "sha256"); want != "" && want != shaHex {
						blobCleanup()
						errs = append(errs, fmt.Sprintf("item %s: document checksum mismatch", it.ID))
						continue
					}
					blobF, ferr := os.Open(blobPath)
					if ferr != nil {
						blobCleanup()
						errs = append(errs, fmt.Sprintf("item %s: could not stage document file", it.ID))
						continue
					}
					ct := dataStrVal(it.Data, "contentType")
					if ct == "" {
						ct = "application/octet-stream"
					}
					perr := s.storage.PutObject(ctx, storage.PutInput{
						Key: store.DocumentObjectKey(wsID, targetID), ContentType: ct,
						Body: blobF, Size: copied, SHA256: shaHex,
						Metadata: map[string]string{"sha256": shaHex},
					})
					blobF.Close()
					if perr != nil {
						blobCleanup()
						errs = append(errs, fmt.Sprintf("item %s: document storage unavailable", it.ID))
						continue
					}
				}
			}
			patchB := buildImportPatch(it, wsID, targetID)
			mut := store.Mutation{MutationID: mutationFor("create", it, patchB), Op: "create", Type: it.Type, ID: targetID, Patch: patchB}
			result, _, aerr := store.Apply(ctx, s.pool, userID(r), subject(r), s.cfg.AuthIssuer, wsID, mut)
			if aerr != nil {
				blobCleanup()
				var ae *httpx.APIError
				if errors.As(aerr, &ae) && ae.Code == "id_conflict" {
					skipped++
					continue
				}
				errs = append(errs, fmt.Sprintf("item %s: %s", it.ID, sanitizeImportErr(aerr)))
				continue
			}
			blobCleanup()
			imported++
			ver := 1
			var rm map[string]any
			if json.Unmarshal(result, &rm) == nil {
				if vf, ok := rm["version"].(float64); ok {
					ver = int(vf)
				}
			}
			existing[targetID] = &importItemInfo{version: ver, deleted: false, typ: it.Type}
			if it.DeletedAt != nil {
				delPatch, _ := json.Marshal(map[string]any{})
				dmut := store.Mutation{MutationID: mutationFor("del", it, delPatch), Op: "delete", Type: it.Type, ID: targetID, BaseVersion: &ver, Patch: delPatch}
				if _, _, derr := store.Apply(ctx, s.pool, userID(r), subject(r), s.cfg.AuthIssuer, wsID, dmut); derr == nil {
					existing[targetID].deleted = true
					existing[targetID].version++
				} else {
					errs = append(errs, fmt.Sprintf("item %s: could not apply exported trash state", it.ID))
				}
			}
		}
		pending = nextPending
		if !progress {
			break
		}
	}
	for _, it := range pending {
		errs = append(errs, fmt.Sprintf("item %s: unresolved references", it.ID))
	}

	// Links.
	if len(expLinks) > 0 {
		linkErrs := s.importLinks(r, wsID, expLinks, existing, idMap)
		errs = append(errs, linkErrs...)
	}
	// Habit logs.
	if len(expHabitLogs) > 0 {
		s.importHabitLogs(r, wsID, expHabitLogs, existing, idMap, &errs)
	}
	if errs == nil {
		errs = []string{}
	}
	return map[string]any{"imported": imported, "skipped": skipped, "errors": errs}, nil
}

func strVal(s *string) string {
	if s == nil {
		return ""
	}
	return *s
}

func dataStrVal(data map[string]json.RawMessage, key string) string {
	raw, ok := data[key]
	if !ok {
		return ""
	}
	var s string
	if json.Unmarshal(raw, &s) != nil {
		return ""
	}
	return s
}

func deterministicImportID(wsID, seed string) string {
	h := sha256.Sum256([]byte(wsID + "|" + seed))
	b := h[:16]
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	hexStr := hex.EncodeToString(b)
	return hexStr[0:8] + "-" + hexStr[8:12] + "-" + hexStr[12:16] + "-" + hexStr[16:20] + "-" + hexStr[20:32]
}

func sanitizeImportErr(err error) string {
	var ae *httpx.APIError
	if errors.As(err, &ae) {
		return ae.Code + ": " + ae.Message
	}
	return "import failed"
}

func buildImportPatch(it exportedItem, wsID, targetID string) []byte {
	patch := map[string]any{}
	patch["title"] = it.Title
	if it.Body != "" {
		patch["body"] = it.Body
	}
	if it.Data != nil {
		data := make(map[string]json.RawMessage, len(it.Data))
		for k, v := range it.Data {
			data[k] = v
		}
		if it.Type == "document" {
			keyB, _ := json.Marshal(store.DocumentObjectKey(wsID, targetID))
			data["objectKey"] = keyB
		}
		patch["data"] = data
	} else if it.Type == "document" {
		patch["data"] = map[string]any{"objectKey": store.DocumentObjectKey(wsID, targetID)}
	}
	if it.Status != "" {
		patch["status"] = it.Status
	}
	if it.Priority != nil {
		patch["priority"] = *it.Priority
	}
	if it.ProjectID != nil {
		patch["projectId"] = *it.ProjectID
	}
	if it.ParentID != nil {
		patch["parentId"] = *it.ParentID
	}
	if it.StartAt != nil {
		patch["startAt"] = *it.StartAt
	}
	if it.EndAt != nil {
		patch["endAt"] = *it.EndAt
	}
	if it.StartDate != nil {
		patch["startDate"] = *it.StartDate
	}
	if it.DueDate != nil {
		patch["dueDate"] = *it.DueDate
	}
	if it.AmountMinor != nil {
		patch["amountMinor"] = *it.AmountMinor
	}
	if it.Currency != nil {
		patch["currency"] = *it.Currency
	}
	if it.Position != nil {
		patch["position"] = *it.Position
	}
	patch["pinned"] = it.Pinned
	if it.Tags != nil {
		patch["tags"] = it.Tags
	}
	if it.ArchivedAt != nil {
		patch["archivedAt"] = *it.ArchivedAt
	}
	b, _ := json.Marshal(patch)
	return b
}

func (s *Server) importLinks(r *http.Request, wsID string, links []exportedLink, existing map[string]*importItemInfo, idMap map[string]string) []string {
	ctx := r.Context()
	valid := map[string]bool{"related": true, "references": true, "depends_on": true, "supersedes": true, "attachment": true}
	errs := []string{}
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		return []string{"links: workspace unavailable"}
	}
	defer tx.Rollback(ctx)
	if err := bumpWorkspaceSeq(ctx, tx, wsID); err != nil {
		return []string{"links: workspace unavailable"}
	}
	seenIDs := map[string]bool{}
	seenEdge := map[string]bool{}
	rows, err := tx.Query(ctx, `SELECT id::text, source_id::text, target_id::text, relation FROM links WHERE workspace_id=$1`, wsID)
	if err == nil {
		for rows.Next() {
			var id, src, dst, rel string
			if err := rows.Scan(&id, &src, &dst, &rel); err == nil {
				seenIDs[id] = true
				seenEdge[src+"|"+dst+"|"+rel] = true
			}
		}
		rows.Close()
	}
	for _, l := range links {
		if !valid[l.Relation] || !validUUID(l.SourceID) || !validUUID(l.TargetID) || l.SourceID == l.TargetID {
			errs = append(errs, "link: invalid exported link")
			continue
		}
		srcID := l.SourceID
		if mapped, ok := idMap[l.SourceID]; ok {
			srcID = mapped
		}
		dstID := l.TargetID
		if mapped, ok := idMap[l.TargetID]; ok {
			dstID = mapped
		}
		if _, ok := existing[srcID]; !ok {
			errs = append(errs, "link: source item missing after import")
			continue
		}
		if _, ok := existing[dstID]; !ok {
			errs = append(errs, "link: target item missing after import")
			continue
		}
		edgeKey := srcID + "|" + dstID + "|" + l.Relation
		if seenEdge[edgeKey] {
			continue
		}
		if l.Relation == "depends_on" {
			var cyclic bool
			err := tx.QueryRow(ctx, `
			WITH RECURSIVE reach(id) AS (
			  SELECT target_id FROM links WHERE workspace_id=$1 AND relation='depends_on' AND source_id=$2
			  UNION
			  SELECT l2.target_id FROM links l2 JOIN reach r ON l2.source_id=r.id
			  WHERE l2.workspace_id=$1 AND l2.relation='depends_on'
			) SELECT EXISTS(SELECT 1 FROM reach WHERE id=$3)`, wsID, dstID, srcID).Scan(&cyclic)
			if err == nil && cyclic {
				errs = append(errs, "link: dependency cycle skipped")
				continue
			}
		}
		linkID := deterministicImportID(wsID, "link|"+l.ID+"|"+srcID+"|"+dstID+"|"+l.Relation)
		var labelPtr *string
		if l.Label != nil && *l.Label != "" {
			labelPtr = l.Label
		}
		if _, err := tx.Exec(ctx, `INSERT INTO links (id, workspace_id, source_id, target_id, relation, label) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING`, linkID, wsID, srcID, dstID, l.Relation, labelPtr); err != nil {
			errs = append(errs, "link: could not import link")
			continue
		}
		seenIDs[linkID] = true
		seenEdge[edgeKey] = true
	}
	if err := tx.Commit(ctx); err != nil {
		return append(errs, "links: commit failed")
	}
	return errs
}

func (s *Server) importHabitLogs(r *http.Request, wsID string, logs []habitLogRow, existing map[string]*importItemInfo, idMap map[string]string, errs *[]string) {
	ctx := r.Context()
	tx, _, err := s.workspaceTx(r, wsID)
	if err != nil {
		*errs = append(*errs, "habit logs: workspace unavailable")
		return
	}
	defer tx.Rollback(ctx)
	for _, h := range logs {
		habitID := h.HabitID
		if mapped, ok := idMap[h.HabitID]; ok {
			habitID = mapped
		}
		info, ok := existing[habitID]
		if !ok || info.typ != "habit" {
			*errs = append(*errs, "habit log: habit missing after import")
			continue
		}
		if h.State != "done" && h.State != "skip" {
			*errs = append(*errs, "habit log: invalid state")
			continue
		}
		if _, err := tx.Exec(ctx, `INSERT INTO habit_logs (workspace_id, habit_id, local_date, state) VALUES ($1,$2,$3::date,$4) ON CONFLICT (habit_id, local_date) DO NOTHING`, wsID, habitID, h.Date, h.State); err != nil {
			*errs = append(*errs, "habit log: could not import log")
		}
	}
	_ = tx.Commit(ctx)
}
