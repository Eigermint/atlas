package main

import (
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"strings"
	"testing"
)

func TestStrictEnvelope(t *testing.T) {
	t.Parallel()
	f := startFixture(t, privateDir(t))
	f.register(t)
	for _, test := range []struct {
		name, path, raw, method, header, value string
		want                                   int
	}{
		{"отсутствует секрет", "/v1/me", "{}", "POST", "Authorization", "", 401},
		{"верхний регистр секрета", "/v1/me", "{}", "POST", "Authorization", "Bearer " + strings.ToUpper(admin), 401},
		{"повтор секрета", "/v1/me", "{}", "POST", "Duplicate", "", 401},
		{"чужой адрес", "/v1/me", "{}", "POST", "Host", "wrong.local", 421},
		{"браузер", "/v1/me", "{}", "POST", "Origin", f.cfg.url, 403},
		{"браузерный сокет", "/v1/stream?project=" + board, "", "GET", "Origin", f.cfg.url, 403},
		{"ключ в запросе", "/v1/stream?project=" + board + "&token=x", "", "GET", "", "", 400},
		{"доступ без допуска", "/v1/stream?project=" + board, "", "GET", "Authorization", "Bearer " + guest, 403},
		{"публикация в сокет", "/v1/stream?project=" + board, "", "POST", "", "", 405},
		{"другая схема", "/v1/me", "{}", "POST", "Content-Type", "text/plain", 415},
		{"команда администратора", "/pair", "{}", "POST", "", "", 404},
		{"закрытая команда", "/v1/recover", "{}", "POST", "", "", 404},
		{"смена метода", "/v1/join", "", "GET", "", "", 405},
		{"параметры запроса", "/v1/me?query=x", "{}", "POST", "", "", 400},
		{"маскировка пути", "/v1/%6de", "{}", "POST", "", "", 400},
		{"неверный health", "/health", "", "POST", "", "", 405},
		{"превышение лимита", "/v1/me", strings.Repeat("x", maxControl+1), "POST", "", "", 413},
	} {
		t.Run(test.name, func(t *testing.T) {
			req, err := http.NewRequestWithContext(t.Context(), test.method, f.cfg.url+test.path, strings.NewReader(test.raw))
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Authorization", "Bearer "+admin)
			req.Header.Set("Content-Type", "application/json")
			switch test.header {
			case "Host":
				req.Host = test.value
			case "Duplicate":
				req.Header.Add("Authorization", "Bearer "+admin)
			case "":
			default:
				req.Header.Set(test.header, test.value)
			}
			response, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			defer response.Body.Close()
			body, err := io.ReadAll(response.Body)
			if err != nil {
				t.Fatal(err)
			}
			if response.StatusCode != test.want || !json.Valid(body) || strings.Contains(string(body), admin) {
				t.Fatalf("HTTP %d, ответ %.120s", response.StatusCode, body)
			}
		})
	}
}

func TestMalformedFields(t *testing.T) {
	t.Parallel()
	good := `{"project":"` + board + `","after":0}`
	malformed := []string{
		"", "{}", "[]", "false", good + "{}", good + " tail", good[:len(good)-1],
		strings.Replace(good, "after", "After", 1),
		strings.Replace(good, "after", "device", 1),
		strings.Replace(good, "0}", `0,"after":1}`, 1),
		strings.Replace(good, "0}", `0,"unknown":null}`, 1),
		strings.Replace(good, "0}", `-1}`, 1),
		strings.Replace(good, "0}", `"0"}`, 1),
		strings.Replace(good, "0}", `null}`, 1),
		strings.Replace(good, board, "short", 1),
	}
	for _, raw := range malformed {
		in := request{action: "pull"}
		if err := in.read(strings.NewReader(raw)); err == nil {
			t.Fatalf("Принято некорректное тело %.100s", raw)
		}
	}
	f := startFixture(t, privateDir(t))
	f.register(t)
	for _, value := range []string{"", "!", "123", "AB==", "aGVs\nbG8="} {
		f.post(t, admin, "presence", object{"project": board, "epoch": 1, "body": value}, 400)
	}
	f.post(t, admin, "invite", object{"project": board, "invite": invitation, "role": "owner"}, 400)
	f.post(t, admin, "push", object{"project": board, "op": firstOp, "epoch": 1, "body": payload, "target": reservedTarget}, 400)
	f.post(t, admin, "presence", object{"project": board, "epoch": 1, "body": strings.Repeat("A", maxPresence+4)}, 413)
	f.post(t, admin, "presence", object{"project": board, "epoch": 1, "body": strings.Repeat("A", maxPresence)}, 200)
}

func TestLargeEventsAndPagination(t *testing.T) {
	t.Parallel()
	f := startFixture(t, privateDir(t))
	f.register(t)
	conn := f.stream(t, admin)
	large := strings.Repeat("A", maxEvent)
	data := object{"project": board, "epoch": 1, "op": firstOp, "body": large + "AAAA"}
	f.post(t, admin, "push", data, 413)
	data["body"] = large
	f.post(t, admin, "push", data, 200)
	if msg := readMessage(t, conn); len(msg) != 1 || msg["type"] != "changed" {
		t.Fatal("Крупный пакет попал в поток")
	}
	data["op"] = secondOp
	data["body"] = base64.StdEncoding.EncodeToString([]byte("next encrypted chunk"))
	f.post(t, admin, "push", data, 200)
	first := f.post(t, admin, "pull", object{"project": board, "after": 0}, 200)
	events := first["events"].([]any)
	if first["latest"] != float64(2) || len(events) != 1 || events[0].(object)["body"] != large {
		t.Fatal("Потерян крупный пакет")
	}
	next := f.post(t, admin, "pull", object{"project": board, "after": 1}, 200)
	events = next["events"].([]any)
	if len(events) != 1 || events[0].(object)["op"] != secondOp {
		t.Fatal("Потеряно продолжение")
	}
	for _, after := range []uint64{2, ^uint64(0)} {
		page := f.post(t, admin, "pull", object{"project": board, "after": after}, 200)
		if len(page["events"].([]any)) != 0 || page["latest"] != float64(2) {
			t.Fatal(page)
		}
	}
}
