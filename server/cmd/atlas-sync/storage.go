package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"time"

	bolt "go.etcd.io/bbolt"
)

const (
	dataFile    = "atlas.db"
	dbVersion   = "1"
	lockTimeout = 500 * time.Millisecond
)

var (
	metaBucket     = []byte("meta")
	projectsBucket = []byte("projects")
	devicesBucket  = []byte("devices")
	tokensBucket   = []byte("tokens")
	eventsBucket   = []byte("events")
	opsBucket      = []byte("ops")
	invitesBucket  = []byte("invites")
	stateKey       = []byte("state")
	versionKey     = []byte("version")
	adminKey       = []byte("owner")
	tables         = [][]byte{metaBucket, projectsBucket, devicesBucket, tokensBucket}
	projectTables  = [][]byte{eventsBucket, opsBucket, invitesBucket}
)

type project struct {
	Epoch       uint64
	Member      string
	MemberRole  string
	Start       uint64
	InviteHash  string
	InviteRole  string
	Until       int64
	Pending     string
	PendingHash string
	Leases      map[string]reservation
}

func (p *project) clearInvite() {
	p.InviteHash = ""
	p.InviteRole = ""
	p.Until = 0
	p.Pending = ""
	p.PendingHash = ""
}

func (p *project) revoke() {
	p.clearInvite()
	p.Member = ""
	p.MemberRole = ""
	p.Start = 0
	p.Epoch++
	p.Leases = nil
}

func checkDir(dir string) error {
	info, err := os.Lstat(dir)
	if err != nil {
		return fmt.Errorf("каталог службы: %w", err)
	}
	if !info.IsDir() || info.Mode().Perm()&0077 != 0 {
		return errors.New("нужен отдельный каталог службы с правами 0700")
	}
	return nil
}

func openStore(dir, command string) (*bolt.DB, error) {
	if command == "serve" {
		if err := os.MkdirAll(dir, 0700); err != nil {
			return nil, fmt.Errorf("создание каталога службы: %w", err)
		}
	}
	if err := checkDir(dir); err != nil {
		return nil, err
	}
	path := filepath.Join(dir, dataFile)
	info, err := os.Lstat(path)
	fresh := errors.Is(err, os.ErrNotExist) && command == "serve"
	if err != nil && !fresh {
		return nil, fmt.Errorf("файл журнала: %w", err)
	}
	if !fresh && (!info.Mode().IsRegular() || info.Mode().Perm()&0077 != 0 || info.Size() == 0) {
		return nil, errors.New("ожидался непустой обычный файл atlas.db с правами 0600")
	}
	db, err := bolt.Open(path, 0600, &bolt.Options{Timeout: lockTimeout, ReadOnly: command == "empty"})
	if err != nil {
		return nil, fmt.Errorf("открытие журнала, проверьте, остановлена ли другая служба: %w", err)
	}
	if fresh {
		err = db.Update(initialize)
	} else {
		err = db.View(checkSchema)
	}
	if err != nil {
		return nil, errors.Join(err, db.Close())
	}
	return db, nil
}

func initialize(tx *bolt.Tx) error {
	for _, name := range tables {
		if _, err := tx.CreateBucket(name); err != nil {
			return fmt.Errorf("создание хранилища: %w", err)
		}
	}
	return tx.Bucket(metaBucket).Put(versionKey, []byte(dbVersion))
}

func checkSchema(tx *bolt.Tx) error {
	for _, name := range tables {
		if tx.Bucket(name) == nil {
			return errors.New("отсутствуют таблицы журнала")
		}
	}
	meta := tx.Bucket(metaBucket)
	if string(meta.Get(versionKey)) != dbVersion {
		return errors.New("несовместимая версия хранилища")
	}
	if owner := string(meta.Get(adminKey)); owner != "" {
		hash := tx.Bucket(devicesBucket).Get([]byte(owner))
		if !isHex(owner, keyChars) || !isHex(string(hash), keyChars) || string(tx.Bucket(tokensBucket).Get(hash)) != owner {
			return errors.New("повреждена запись владельца")
		}
	} else {
		return checkEmpty(tx)
	}
	return nil
}

func createProject(tx *bolt.Tx, id string) error {
	projects := tx.Bucket(projectsBucket)
	if projects.Bucket([]byte(id)) != nil {
		return nil
	}
	bucket, err := projects.CreateBucket([]byte(id))
	if err != nil {
		return fmt.Errorf("создание проекта: %w", err)
	}
	for _, name := range projectTables {
		if _, err = bucket.CreateBucket(name); err != nil {
			return fmt.Errorf("создание журнала проекта: %w", err)
		}
	}
	return saveProject(bucket, project{Epoch: 1})
}

func readProject(bucket *bolt.Bucket) (project, error) {
	var p project
	for _, name := range projectTables {
		if bucket.Bucket(name) == nil {
			return p, errors.New("журнал проекта повреждён")
		}
	}
	if err := json.Unmarshal(bucket.Get(stateKey), &p); err != nil {
		return p, fmt.Errorf("чтение проекта: %w", err)
	}
	if p.Epoch == 0 || p.Start > bucket.Bucket(eventsBucket).Sequence() {
		return p, errors.New("неверная позиция проекта")
	}
	return p, nil
}

func saveProject(bucket *bolt.Bucket, p project) error {
	raw, err := json.Marshal(p)
	if err != nil {
		return fmt.Errorf("подготовка проекта к записи: %w", err)
	}
	return bucket.Put(stateKey, raw)
}

func maintenance(dir, action string) (err error) {
	if action == "empty" {
		if err = checkDir(dir); err != nil {
			return err
		}
		if _, err = os.Lstat(filepath.Join(dir, dataFile)); errors.Is(err, os.ErrNotExist) {
			return nil
		}
	}
	db, err := openStore(dir, action)
	if err != nil {
		return err
	}
	defer func() { err = errors.Join(err, db.Close()) }()
	if action == "empty" {
		return db.View(checkEmpty)
	}
	if action != "recover" {
		return errors.New("неизвестная команда обслуживания")
	}
	if err = db.View(func(tx *bolt.Tx) error {
		var first error
		for issue := range tx.Check() {
			if first == nil {
				first = issue
			}
		}
		return first
	}); err != nil {
		return fmt.Errorf("проверка целостности журнала: %w", err)
	}
	return db.Update(recoverAccess)
}

func checkEmpty(tx *bolt.Tx) error {
	if tx.Bucket(metaBucket).Get(adminKey) != nil {
		return errors.New("владелец уже привязан")
	}
	for _, name := range [][]byte{devicesBucket, tokensBucket, projectsBucket} {
		if first, _ := tx.Bucket(name).Cursor().First(); first != nil {
			return errors.New("хранилище содержит данные")
		}
	}
	return nil
}

func recoverAccess(tx *bolt.Tx) error {
	owner := tx.Bucket(metaBucket).Get(adminKey)
	if len(owner) == 0 {
		return checkEmpty(tx)
	}
	hash := string(tx.Bucket(devicesBucket).Get(owner))
	for _, name := range [][]byte{devicesBucket, tokensBucket} {
		if err := tx.DeleteBucket(name); err != nil {
			return fmt.Errorf("очистка доступа: %w", err)
		}
		if _, err := tx.CreateBucket(name); err != nil {
			return fmt.Errorf("подготовка доступа владельца: %w", err)
		}
	}
	if err := register(tx, string(owner), hash); err != nil {
		return err
	}
	projects := tx.Bucket(projectsBucket)
	return projects.ForEachBucket(func(id []byte) error {
		b := projects.Bucket(id)
		p, err := readProject(b)
		if err != nil {
			return err
		}
		p.revoke()
		return saveProject(b, p)
	})
}
