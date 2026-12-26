package main

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strconv"
	"strings"
)

const (
	keyChars    = 64
	idChars     = 32
	maxEvent    = 4 << 20
	maxPresence = 4 << 10
	maxControl  = 8 << 10
)

type apiError struct {
	status  int
	Code    string `json:"error"`
	Message string `json:"message"`
}

func (e *apiError) Error() string { return e.Message }

var (
	invalid      = &apiError{400, "invalid_request", "Проверьте поля запроса."}
	unauthorized = &apiError{401, "unauthorized", "Устройство не авторизовано."}
	forbidden    = &apiError{403, "forbidden", "Доступ закрыт."}
	invalidCode  = &apiError{403, "invalid_code", "Код привязки недействителен."}
	missing      = &apiError{404, "not_found", "Такого адреса нет."}
	wrongMethod  = &apiError{405, "method_not_allowed", "Метод запроса не поддерживается."}
	conflict     = &apiError{409, "conflict", "Состояние изменилось. Обновите данные проекта."}
	wrongEpoch   = &apiError{409, "epoch", "Нужно обновить ключи проекта."}
	wrongLease   = &apiError{409, "lease", "Нет действующей брони на эту цель."}
	needSnapshot = &apiError{409, "snapshot_pending", "Ожидается первый снимок от владельца."}
	tooLarge     = &apiError{413, "too_large", "Пакет превышает лимит."}
	wrongType    = &apiError{415, "unsupported_media_type", "Отправьте объект JSON."}
	wrongHost    = &apiError{421, "wrong_host", "Проверьте адрес службы."}
	limited      = &apiError{429, "rate_limited", "Слишком много запросов. Повторите позже."}
	unavailable  = &apiError{503, "unavailable", "Служба временно недоступна."}
	storageFull  = &apiError{507, "storage_full", "Журнал заполнен. Обратитесь к владельцу службы."}
)

type request struct {
	action, hash                        string
	project, device, invite, code, role string
	op, body, target, lease             string
	epoch, after                        uint64
}

var requiredFields = map[string]string{
	"pair":     "code device",
	"me":       "",
	"create":   "project",
	"invite":   "project invite role",
	"join":     "project invite device",
	"status":   "project",
	"accept":   "project device",
	"reject":   "project",
	"revoke":   "project device",
	"push":     "project epoch op body",
	"pull":     "project after",
	"lock":     "project target lease epoch",
	"unlock":   "project target lease epoch",
	"presence": "project epoch body",
}

func digest(secret string) string {
	hash := sha256.Sum256([]byte(secret))
	return hex.EncodeToString(hash[:])
}

func isHex(s string, length int) bool {
	if len(s) != length {
		return false
	}
	for _, c := range s {
		if !(c >= '0' && c <= '9' || c >= 'a' && c <= 'f') {
			return false
		}
	}
	return true
}

func token(header http.Header) string {
	values := header.Values("Authorization")
	if len(values) != 1 {
		return ""
	}
	key, ok := strings.CutPrefix(values[0], "Bearer ")
	if !ok || !isHex(key, keyChars) {
		return ""
	}
	return digest(key)
}

func (in *request) read(body io.Reader) error {
	allowed := map[string]bool{}
	for _, field := range strings.Fields(requiredFields[in.action]) {
		allowed[field] = true
	}
	if in.action == "push" {
		allowed["lease"] = false
		allowed["target"] = false
	}
	decoder := json.NewDecoder(body)
	decoder.UseNumber()
	first, err := decoder.Token()
	if err != nil || first != json.Delim('{') {
		return badJSON(err)
	}
	for decoder.More() {
		name, err := decoder.Token()
		if err != nil {
			return badJSON(err)
		}
		key, _ := name.(string)
		if _, ok := allowed[key]; !ok {
			return invalid
		}
		delete(allowed, key)
		val, err := decoder.Token()
		if err != nil {
			return badJSON(err)
		}
		if err := in.field(key, val); err != nil {
			return err
		}
	}
	last, err := decoder.Token()
	if err != nil || last != json.Delim('}') {
		return badJSON(err)
	}
	if _, err = decoder.Token(); err != io.EOF {
		return badJSON(err)
	}
	for _, required := range allowed {
		if required {
			return invalid
		}
	}
	if (in.lease == "") != (in.target == "") {
		return invalid
	}
	return nil
}

func badJSON(err error) error {
	var limit *http.MaxBytesError
	if errors.As(err, &limit) {
		return tooLarge
	}
	return invalid
}

func (in *request) field(key string, val any) error {
	if key == "epoch" || key == "after" {
		raw, ok := val.(json.Number)
		if !ok {
			return invalid
		}
		n, err := strconv.ParseUint(string(raw), 10, 64)
		if err != nil {
			return invalid
		}
		if key == "after" {
			in.after = n
		} else {
			in.epoch = n
		}
		return nil
	}
	s, ok := val.(string)
	if !ok {
		return invalid
	}
	switch key {
	case "role":
		if s != "editor" && s != "viewer" {
			return invalid
		}
		in.role = s
	case "body":
		limit := maxEvent
		if in.action == "presence" {
			limit = maxPresence
		}
		if len(s) > limit {
			return tooLarge
		}
		if s == "" || strings.ContainsAny(s, "\r\n") {
			return invalid
		}
		if _, err := base64.StdEncoding.Strict().DecodeString(s); err != nil {
			return invalid
		}
		in.body = s
	default:
		dst := map[string]*string{"project": &in.project, "device": &in.device, "code": &in.code, "invite": &in.invite, "op": &in.op, "target": &in.target, "lease": &in.lease}
		length := idChars
		if key == "device" || key == "code" {
			length = keyChars
		}
		if dst[key] == nil || !isHex(s, length) {
			return invalid
		}
		*dst[key] = s
	}
	return nil
}
