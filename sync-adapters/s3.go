// SPDX-License-Identifier: GPL-3.0-only
package syncadapters

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"fmt"
	core "inkstone/synccore"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"sort"
	"strings"
	"time"
)

// Bucket URL may use virtual-hosted or path style. Prefix is always mandatory.
var ErrStoreLogin = fmt.Errorf("storage authentication denied: %w", ErrAccess)
var ErrStoreClock = fmt.Errorf("storage clock mismatch: %w", ErrAccess)
var ErrStoreLimit = errors.New("storage request throttled")

func s3Failure(resp *http.Response, method string) error {
	// Only a known code is mapped. Never return an XML message, key, request ID, URL or request body.
	defer resp.Body.Close()
	var v struct {
		XMLName xml.Name `xml:"Error"`
		Code    string   `xml:"Code"`
	}
	_ = xml.NewDecoder(io.LimitReader(resp.Body, 8192)).Decode(&v)
	switch resp.StatusCode {
	case 404:
		return core.ErrNotFound
	case 412:
		return core.ErrPrecondition
	case 409:
		if v.Code == "ConditionalRequestConflict" {
			return core.ErrPrecondition
		}
	case 401, 403, 400:
		switch v.Code {
		case "RequestTimeTooSkewed", "RequestExpired":
			return ErrStoreClock
		case "AccessDenied", "InvalidAccessKeyId", "SignatureDoesNotMatch", "ExpiredToken", "InvalidToken", "AuthorizationHeaderMalformed", "TokenRefreshRequired":
			return ErrStoreLogin
		}
		if resp.StatusCode == 401 || resp.StatusCode == 403 {
			return ErrStoreLogin
		}
	case 429, 503:
		return retryHeader32(resp.Header.Get("Retry-After"),time.Now())
	}
	return bucketStatus32{resp.StatusCode,method}
}

type S3 struct {
	base   url.URL
	prefix string
	auth   s3Auth
	client *http.Client
}
type s3Auth struct{ Region, AccessKey, SecretKey, SessionToken string }

func NewS3(bucket, prefix, region, user, secret, token string) (*S3, error) {
	dav, err := NewWebDAV(bucket, "", "")
	if err != nil || !validKey(prefix) || strings.Contains(dav.base.Path, "//") {
		return nil, core.ErrUnsupported
	}
	return &S3{*dav.base, prefix + "/", s3Auth{region, user, secret, token}, dav.client}, nil
}
func (b *S3) Close() { b.client.CloseIdleConnections() }
func (b *S3) request(ctx context.Context, method, key string, query url.Values, data []byte, expected *string) (*http.Response, error) {
	return b.requestConditional35(ctx,method,key,query,data,expected,"")
}
func (b *S3) requestConditional35(ctx context.Context, method,key string, query url.Values,data []byte,expected *string,none string)(*http.Response,error){
 u := b.base
 if key != "" {
		if !validKey(key) {
			return nil, core.ErrIntegrity
		}
		u.Path += b.prefix + key
	}
	u.RawQuery = strings.ReplaceAll(query.Encode(), "+", "%20")
	r, err := http.NewRequestWithContext(ctx, method, u.String(), bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	r.GetBody = nil
	r.Header.Set("Accept-Encoding", "identity")
	if expected != nil {
		if *expected == "" {
			r.Header.Set("If-None-Match", "*")
		} else if strongETag(*expected) != "" {
			r.Header.Set("If-Match", *expected)
		} else {
			return nil, core.ErrUnsupported
		}
	}
	if none!=""{if method!="GET"||strongETag(none)==""{return nil,core.ErrIntegrity};r.Header.Set("If-None-Match",none)}
 if err = signInkS3(r, b.auth, data, time.Now()); err != nil {
		return nil, err
	}
	resp, err := b.client.Do(r)
	if err != nil {
		return nil, err
	}
	if resp.StatusCode != 200 && resp.StatusCode != 204 && !(method=="GET"&&none!=""&&resp.StatusCode==304) {
		failure := s3Failure(resp, method)
		// Some S3-compatible HTTP servers reject a conditional PUT before consuming
		// its request body. Do not reuse a potentially half-closed socket for the
		// next operation. Never replay a PUT whose server outcome is unknown.
		if method == http.MethodPut {
			b.client.CloseIdleConnections()
		}
		return nil, failure
	}
	return resp, nil
}
func (b *S3) Get(ctx context.Context, key string) (io.ReadCloser, core.ObjectInfo, error) {
	if !validKey(key) {
		return nil, core.ObjectInfo{}, core.ErrIntegrity
	}
	r, err := b.request(ctx, "GET", key, nil, nil, nil)
	if err != nil {
		return nil, core.ObjectInfo{}, err
	}
	return r.Body, core.ObjectInfo{Size: r.ContentLength, Validator: strongETag(r.Header.Get("ETag"))}, nil
}
func (b *S3) Put(ctx context.Context, key string, body io.Reader, n int64, expected *string) (core.ObjectInfo, error) {
	if !validKey(key) || expected == nil || n < 0 || n > 33<<20 {
		return core.ObjectInfo{}, core.ErrUnsupported
	}
	raw, err := io.ReadAll(io.LimitReader(body, n+1))
	if err != nil || int64(len(raw)) != n {
		return core.ObjectInfo{}, core.ErrIntegrity
	}
	r, err := b.request(ctx, "PUT", key, nil, raw, expected)
	if err != nil {
		return core.ObjectInfo{}, err
	}
	defer r.Body.Close()
	return core.ObjectInfo{Size: n, Validator: strongETag(r.Header.Get("ETag"))}, nil
}
func(b *S3) List(ctx context.Context,prefix string)([]string,error){return b.listTagged35(ctx,prefix,nil)}
func(b *S3) DeviceList35(ctx context.Context)([]string,map[string]string,error){tags:=map[string]string{};keys,e:=b.listTagged35(ctx,"devices/",tags);return keys,tags,e}
func (b *S3) listTagged35(ctx context.Context, prefix string,tags map[string]string) ([]string, error) {
	if _, err := listDir(prefix); err != nil {
		return nil, err
	}
	query := url.Values{"list-type": {"2"}, "prefix": {b.prefix + prefix}}
	out := []string{}
	seen := map[string]bool{}
	for range 1024 {
		resp, err := b.request(ctx, "GET", "", query, nil, nil)
		if err != nil {
			return nil, err
		}
		page := struct {
			XMLName xml.Name `xml:"ListBucketResult"`
			Rows []struct{Key, ETag string} `xml:"Contents"`
			More    *bool    `xml:"IsTruncated"`
			Prefix  string   `xml:"Prefix"`
			Next    string   `xml:"NextContinuationToken"`
		}{}
		raw, err := io.ReadAll(io.LimitReader(resp.Body, (8<<20)+1))
		resp.Body.Close()
		if err != nil || len(raw) > 8<<20 || xml.Unmarshal(raw, &page) != nil || page.More == nil || page.Prefix != b.prefix+prefix {
			return nil, core.ErrIntegrity
		}
		for _, row := range page.Rows { k:=row.Key
			if !strings.HasPrefix(k, b.prefix+prefix) || !validKey(strings.TrimPrefix(k, b.prefix)) || seen["k"+k] || len(out) >= maxListEntries {
				return nil, core.ErrIntegrity
			}
			if tags!=nil{tags[strings.TrimPrefix(k,b.prefix)]=strongETag(row.ETag)}
   out = append(out, strings.TrimPrefix(k, b.prefix))
			seen["k"+k] = true
		}
		if !*page.More {
			sort.Strings(out)
			return out, nil
		}
		if page.Next == "" || seen["p"+page.Next] {
			return nil, core.ErrIntegrity
		}
		seen["p"+page.Next] = true
		query.Set("continuation-token", page.Next)
	}
	return nil, core.ErrUnsupported
}

var safeAWSRegion = regexp.MustCompile("^[a-z0-9-]{1,48}$")
var safeAWSKey = regexp.MustCompile("^[A-Za-z0-9_+=,.@-]{1,256}$")

// AWS Signature Version 4 encodes each path segment using the RFC3986
// unreserved characters. The path is not subsequently cleaned by the signer.
func s3Path(path string) string {
	const hexup = "0123456789ABCDEF"
	var b strings.Builder
	for _, c := range []byte(path) {
		if c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' ||
			c >= '0' && c <= '9' || c == '-' || c == '_' || c == '.' || c == '~' || c == '/' {
			b.WriteByte(c)
		} else {
			b.WriteByte('%')
			b.WriteByte(hexup[c>>4])
			b.WriteByte(hexup[c&15])
		}
	}
	return b.String()
}

func syncSHA256(body []byte) string {
	sum := sha256.Sum256(body)
	return hex.EncodeToString(sum[:])
}

func syncHMAC(key []byte, message string) []byte {
	h := hmac.New(sha256.New, key)
	_, _ = h.Write([]byte(message))
	return h.Sum(nil)
}

func signInkS3(r *http.Request, q s3Auth, payload []byte, now time.Time) error {
	return signInkS3Hash(r, q, syncSHA256(payload), now)
}

// Attachment uploads use the separately verified local hash. Do not buffer
// the file, sign an empty payload or weaken authentication to UNSIGNED-PAYLOAD.
func signInkS3Hash(r *http.Request, q s3Auth, h string, now time.Time) error {
	if len(h) != 64 {
		return core.ErrIntegrity
	}
	if !safeAWSRegion.MatchString(q.Region) || !safeAWSKey.MatchString(q.AccessKey) ||
		q.SecretKey == "" || len(q.SecretKey) > 512 || len(q.SessionToken) > 8192 ||
		strings.ContainsAny(q.SessionToken, "\r\n\x00") {
		return errors.New("请输入有效的 S3 区域、访问密钥和秘密密钥。")
	}
	canonicalPath := s3Path(r.URL.Path)
	r.URL.RawPath = canonicalPath
	ts := now.UTC().Format("20060102T150405Z")
	stamp := ts[:8]
	r.Header.Set("X-Amz-Content-Sha256", h)
	r.Header.Set("X-Amz-Date", ts)
	if q.SessionToken != "" {
		r.Header.Set("X-Amz-Security-Token", strings.TrimSpace(q.SessionToken))
	}
	list := map[string]string{"host": r.URL.Host, "x-amz-date": ts, "x-amz-content-sha256": h}
	for _, name := range []string{"x-amz-security-token", "if-match", "if-none-match", "content-type", "range"} {
		if v := r.Header.Get(name); v != "" {
			list[name] = strings.Join(strings.Fields(v), " ")
		}
	}
	keys := make([]string, 0, len(list))
	for n := range list {
		keys = append(keys, n)
	}
	sort.Strings(keys)
	signedHeaders := strings.Join(keys, ";")
	var canonical strings.Builder
	for _, n := range keys {
		fmt.Fprintf(&canonical, "%s:%s\n", n, list[n])
	}
	canon := strings.Join([]string{r.Method, canonicalPath, r.URL.RawQuery, canonical.String(), signedHeaders, h}, "\n")
	scope := stamp + "/" + q.Region + "/s3/aws4_request"
	toSign := strings.Join([]string{"AWS4-HMAC-SHA256", ts, scope, syncSHA256([]byte(canon))}, "\n")
	k := syncHMAC([]byte("AWS4"+q.SecretKey), stamp)
	k = syncHMAC(k, q.Region)
	k = syncHMAC(k, "s3")
	k = syncHMAC(k, "aws4_request")
	sig := hex.EncodeToString(syncHMAC(k, toSign))
	r.Header.Set("Authorization", "AWS4-HMAC-SHA256 Credential="+q.AccessKey+"/"+scope+", SignedHeaders="+signedHeaders+", Signature="+sig)
	return nil
}

func(b *S3) Unchanged35(ctx context.Context,k,tag string)(bool,error){if strongETag(tag)==""{return false,nil};r,e:=b.requestConditional35(ctx,"GET",k,nil,nil,nil,tag);if e!=nil{var h bucketStatus32;if errors.As(e,&h)&&(h.status==400||h.status==405||h.status==501){return false,nil};return false,e};defer r.Body.Close();return r.StatusCode==304&&strongETag(r.Header.Get("ETag"))==tag,nil}
