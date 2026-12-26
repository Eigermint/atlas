operations := doctor install status pair logs restart stop start backup update rollback restore
.PHONY: help linux-release linux-smoke $(operations)

help:
	@printf '%s\n' \
		'make doctor                    Система, порты и готовность к установке' \
		'make install MODE=docker DOMAIN=atlas.example.org [PROXY=external]' \
		'make install MODE=native DOMAIN=atlas.example.org [PROXY=external]' \
		'make status | logs | pair      Состояние, журнал, код владельца' \
		'make restart | stop | start    Управление службой' \
		'make backup                    Зашифрованная копия с краткой остановкой' \
		'make update VERSION=…          Из нового проверенного комплекта' \
		'make rollback                  Вернуть предыдущую версию' \
		'make restore BACKUP=/…         На чистом остановленном экземпляре'
	@if test -d server; then printf '%s\n' 'make linux-release VERSION=…   Архивы для amd64 и arm64'; fi

$(operations):
	@python3 -I deploy/admin.py $@

linux-release:
	@python3 -I deploy/release.py

linux-smoke:
	@python3 -I deploy/smoke.py
