operations := doctor install status pair logs restart stop start backup update rollback restore
.PHONY: help linux-release linux-smoke $(operations)

help:
	@printf '%s\n' \
		'make doctor                    Check the host, ports, and prerequisites' \
		'make install MODE=docker DOMAIN=atlas.example.org [PROXY=external]' \
		'make install MODE=native DOMAIN=atlas.example.org [PROXY=external]' \
		'make status | logs | pair      Inspect status, read logs, or issue a pairing code' \
		'make restart | stop | start    Control the service' \
		'make backup                    Pause briefly to create an encrypted backup' \
		'make update VERSION=…          Run from the new verified release' \
		'make rollback                  Switch back to the previous version' \
		'make restore BACKUP=/…         Restore on a clean, stopped instance'
	@if test -d server; then printf '%s\n' 'make linux-release VERSION=…   Build amd64 and arm64 archives'; fi

$(operations):
	@python3 -I deploy/admin.py $@

linux-release:
	@python3 -I deploy/release.py

linux-smoke:
	@python3 -I deploy/smoke.py
