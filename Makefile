VERSION     ?= latest
PLATFORMS   ?= linux/arm64,linux/amd64
ORG         ?= rhn_support_ikanse
IMAGE       ?= quay.io/${ORG}/telemetry-advisor-console-plugin:${VERSION}

.PHONY: install-frontend
install-frontend:
	cd web && npm install

.PHONY: install-frontend-ci
install-frontend-ci:
	cd web && npm ci --ignore-scripts --omit=optional

.PHONY: install-frontend-ci-clean
install-frontend-ci-clean: install-frontend-ci
	cd web && npm cache clean --force

.PHONY: build-frontend
build-frontend:
	cd web && npm run build

.PHONY: start-frontend
start-frontend:
	cd web && npm run start

.PHONY: start-console
start-console:
	./scripts/start-console.sh

.PHONY: lint-frontend
lint-frontend:
	cd web && npm run lint

.PHONY: test-unit-frontend
test-unit-frontend:
	cd web && npm run test:unit

.PHONY: install-backend
install-backend:
	go mod download

.PHONY: test-unit-backend
test-unit-backend:
	go test ./cmd/... ./pkg/...

.PHONY: build-backend
build-backend:
	go build $(BUILD_OPTS) -o telemetry-advisor-console-plugin -mod=readonly cmd/plugin-backend.go

.PHONY: start-backend
start-backend:
	go run ./cmd/plugin-backend.go -port='9002' -static-path='./web/dist'

.PHONY: build-image
build-image: install
	./scripts/build-image.sh

.PHONY: install
install: install-frontend install-backend

.PHONY: podman-cross-build
podman-cross-build:
	podman manifest rm ${IMAGE} || true
	podman manifest create ${IMAGE}
	podman build --platform=${PLATFORMS} --manifest ${IMAGE} -f Dockerfile
	podman manifest push ${IMAGE}
