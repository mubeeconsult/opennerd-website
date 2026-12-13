.PHONY: build check test all run docker backup
all: build check test
build:  ; python3 tools/seo.py
check:  ; python3 tools/check.py
test:   ; cd backend/server && npm test
run:    build ; cd backend/server && node server.js
docker: ; docker build -t opennerd .
backup: ; cd backend/server && node backup.js
