package storage

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"time"
)

var ErrNotFound = errors.New("object not found")

type Error struct {
	StatusCode int
	Code       string
	Message    string
}

func (e *Error) Error() string {
	if e.Code != "" {
		return fmt.Sprintf("storage error %d %s", e.StatusCode, e.Code)
	}
	return fmt.Sprintf("storage error %d", e.StatusCode)
}

func IsNotFound(err error) bool { return errors.Is(err, ErrNotFound) }

type ObjectInfo struct {
	ContentType string
	Size        int64
	ETag        string
	Metadata    map[string]string
}

type PutInput struct {
	Key         string
	ContentType string
	Body        io.Reader
	Size        int64
	SHA256      string // hex digest of Body; signed when present
	Metadata    map[string]string
}

type Client struct {
	Endpoint   string
	Bucket     string
	AccessKey  string
	SecretKey  string
	Region     string
	HTTPClient *http.Client
}

func New(endpoint, bucket, accessKey, secretKey, region string) *Client {
	if region == "" {
		region = "us-east-1"
	}
	return &Client{
		Endpoint:   strings.TrimRight(endpoint, "/"),
		Bucket:     bucket,
		AccessKey:  accessKey,
		SecretKey:  secretKey,
		Region:     region,
		HTTPClient: &http.Client{Timeout: 60 * time.Second},
	}
}

func (c *Client) Configured() bool {
	return c != nil && c.Endpoint != "" && c.Bucket != "" && c.AccessKey != "" && c.SecretKey != ""
}

func escapeKey(key string) string {
	parts := strings.Split(key, "/")
	for i, p := range parts {
		parts[i] = url.PathEscape(p)
	}
	return strings.Join(parts, "/")
}

func (c *Client) objectURL(key string) string {
	return c.Endpoint + "/" + escapeKey(c.Bucket) + "/" + escapeKey(key)
}

const emptySHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

func hmacSHA256(key, data []byte) []byte {
	h := hmac.New(sha256.New, key)
	h.Write(data)
	return h.Sum(nil)
}

func (c *Client) sign(req *http.Request, payloadHash string, now time.Time) {
	if payloadHash == "" {
		payloadHash = emptySHA256
	}
	amzDate := now.UTC().Format("20060102T150405Z")
	dateStamp := now.UTC().Format("20060102")
	req.Header.Set("x-amz-date", amzDate)
	req.Header.Set("x-amz-content-sha256", payloadHash)

	// Canonical headers: host + all x-amz-* present, sorted.
	headers := map[string]string{"host": req.URL.Host}
	for k, vs := range req.Header {
		lk := strings.ToLower(k)
		if strings.HasPrefix(lk, "x-amz-") {
			headers[lk] = strings.Join(vs, ",")
		}
	}
	// Content-Type participates when set (PUT).
	if ct := req.Header.Get("Content-Type"); ct != "" {
		headers["content-type"] = ct
	}
	if req.ContentLength >= 0 && req.Method == http.MethodPut {
		headers["content-length"] = fmt.Sprintf("%d", req.ContentLength)
	}
	names := make([]string, 0, len(headers))
	for n := range headers {
		names = append(names, n)
	}
	sort.Strings(names)
	var canonHeaders strings.Builder
	for _, n := range names {
		canonHeaders.WriteString(n + ":" + strings.TrimSpace(headers[n]) + "\n")
	}
	signedHeaders := strings.Join(names, ";")
	canonURI := req.URL.EscapedPath()
	if canonURI == "" {
		canonURI = "/"
	}
	canonicalRequest := strings.Join([]string{
		req.Method,
		canonURI,
		req.URL.RawQuery,
		canonHeaders.String(),
		signedHeaders,
		payloadHash,
	}, "\n")
	scope := fmt.Sprintf("%s/%s/s3/aws4_request", dateStamp, c.Region)
	canonHash := sha256.Sum256([]byte(canonicalRequest))
	stringToSign := strings.Join([]string{
		"AWS4-HMAC-SHA256",
		amzDate,
		scope,
		hex.EncodeToString(canonHash[:]),
	}, "\n")
	kDate := hmacSHA256([]byte("AWS4"+c.SecretKey), []byte(dateStamp))
	kRegion := hmacSHA256(kDate, []byte(c.Region))
	kService := hmacSHA256(kRegion, []byte("s3"))
	kSigning := hmacSHA256(kService, []byte("aws4_request"))
	signature := hex.EncodeToString(hmacSHA256(kSigning, []byte(stringToSign)))
	auth := fmt.Sprintf("AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s",
		c.AccessKey, scope, signedHeaders, signature)
	req.Header.Set("Authorization", auth)
}

func (c *Client) do(req *http.Request, payloadHash string) (*http.Response, error) {
	c.sign(req, payloadHash, time.Now())
	client := c.HTTPClient
	if client == nil {
		client = http.DefaultClient
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		return resp, nil
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 64*1024))
	code := ""
	var x struct {
		Code    string `xml:"Code"`
		Message string `xml:"Message"`
	}
	_ = xml.Unmarshal(body, &x)
	code = x.Code
	if resp.StatusCode == http.StatusNotFound || code == "NoSuchKey" || code == "NotFound" || code == "NoSuchBucket" {
		// NoSuchBucket is a configuration error, but for a single object
		// the caller treats missing as not-found only for keys; surface
		// bucket errors as Error except NoSuchKey/NotFound.
		if code == "NoSuchKey" || code == "NotFound" || code == "" {
			return nil, fmt.Errorf("%w: %s", ErrNotFound, code)
		}
	}
	return nil, &Error{StatusCode: resp.StatusCode, Code: code, Message: x.Message}
}

func (c *Client) PutObject(ctx context.Context, in PutInput) error {
	if !c.Configured() {
		return errors.New("storage is not configured")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, c.objectURL(in.Key), in.Body)
	if err != nil {
		return err
	}
	req.ContentLength = in.Size
	if in.ContentType != "" {
		req.Header.Set("Content-Type", in.ContentType)
	}
	for k, v := range in.Metadata {
		req.Header.Set("x-amz-meta-"+strings.ToLower(k), v)
	}
	payloadHash := in.SHA256
	resp, err := c.do(req, payloadHash)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	return nil
}

func (c *Client) GetObject(ctx context.Context, key string) (io.ReadCloser, ObjectInfo, error) {
	if !c.Configured() {
		return nil, ObjectInfo{}, errors.New("storage is not configured")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.objectURL(key), nil)
	if err != nil {
		return nil, ObjectInfo{}, err
	}
	resp, err := c.do(req, emptySHA256)
	if err != nil {
		return nil, ObjectInfo{}, err
	}
	info := ObjectInfo{
		ContentType: resp.Header.Get("Content-Type"),
		Size:        resp.ContentLength,
		ETag:        strings.Trim(resp.Header.Get("ETag"), "\""),
		Metadata:    map[string]string{},
	}
	for k, vs := range resp.Header {
		lk := strings.ToLower(k)
		if strings.HasPrefix(lk, "x-amz-meta-") {
			info.Metadata[strings.TrimPrefix(lk, "x-amz-meta-")] = strings.Join(vs, ",")
		}
	}
	return resp.Body, info, nil
}

func (c *Client) HeadObject(ctx context.Context, key string) (ObjectInfo, error) {
	if !c.Configured() {
		return ObjectInfo{}, errors.New("storage is not configured")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, c.objectURL(key), nil)
	if err != nil {
		return ObjectInfo{}, err
	}
	resp, err := c.do(req, emptySHA256)
	if err != nil {
		return ObjectInfo{}, err
	}
	defer resp.Body.Close()
	info := ObjectInfo{
		ContentType: resp.Header.Get("Content-Type"),
		Size:        resp.ContentLength,
		ETag:        strings.Trim(resp.Header.Get("ETag"), "\""),
		Metadata:    map[string]string{},
	}
	for k, vs := range resp.Header {
		lk := strings.ToLower(k)
		if strings.HasPrefix(lk, "x-amz-meta-") {
			info.Metadata[strings.TrimPrefix(lk, "x-amz-meta-")] = strings.Join(vs, ",")
		}
	}
	return info, nil
}

func (c *Client) DeleteObject(ctx context.Context, key string) error {
	if !c.Configured() {
		return errors.New("storage is not configured")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodDelete, c.objectURL(key), nil)
	if err != nil {
		return err
	}
	resp, err := c.do(req, emptySHA256)
	if err != nil {
		if IsNotFound(err) {
			return nil // delete is idempotent
		}
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	return nil
}
