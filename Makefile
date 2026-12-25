# C-UAS C2 reference scaffold — developer entry points.
# See docs/QUICKSTART.md for the guided walkthrough.

COMPOSE ?= docker compose
PY ?= python3
VENV ?= .venv

.PHONY: help up down logs demo test venv lint validate-specs run-c2 run-sim clean cop-smoke

help: ## Show this help
	@grep -E '^[a-zA-Z_-]+:.*?## .*$$' $(MAKEFILE_LIST) | sort | \
	awk 'BEGIN {FS = ":.*?## "}; {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}'

up: ## Build & start NATS + c2-core + sensor-sim
	$(COMPOSE) up --build -d
	@echo "c2-core API docs: http://localhost:8000/docs"

down: ## Stop and remove the stack
	$(COMPOSE) down -v

logs: ## Tail all service logs
	$(COMPOSE) logs -f

demo: ## Run the scripted any-sensor/any-shooter walkthrough against a running stack
	$(PY) scripts/demo.py

venv: ## Create a local venv and install c2-core + test deps
	$(PY) -m venv $(VENV)
	$(VENV)/bin/pip install -U pip
	$(VENV)/bin/pip install -r services/c2-core/requirements.txt -r requirements-dev.txt
	$(VENV)/bin/pip install -r services/exercise_service/requirements.txt

test: ## Run the unit tests (no broker needed)
	$(VENV)/bin/pytest -q || ( echo "run 'make venv' first if deps are missing" && exit 1 )

validate-specs: ## Validate JSON Schemas / OpenAPI / AsyncAPI structure
	$(VENV)/bin/python scripts/validate_specs.py

cop-smoke: ## Headless browser smoke + behavior tests of the web COP (installs Playwright + Chromium)
	$(VENV)/bin/pip install -q playwright
	$(VENV)/bin/python -m playwright install --with-deps chromium
	node --test tests/test_debrief.mjs tests/test_workstation.mjs
	C_UAS_ROOM_URL=https://cuas.insightfuldefense.com/exercise.html $(VENV)/bin/pytest -v -s tests/test_shared_map_e2e.py tests/test_shared_exercise_e2e.py tests/test_production_readback.py -k "deployed or public_assets"
	# Check hosted multiplayer map synchronization, participant recovery, replay, site icons and voice cues

exercise: ## Run the persistent shared training exercise on localhost:8787
	$(VENV)/bin/python scripts/run_exercise.py

build-cop: ## Regenerate the COP distribution copies from site/index.html (stamps COP_BUILD)
	$(PY) scripts/build_cop.py

lint: ## Byte-compile all Python (cheap syntax check)
	$(PY) -m compileall -q services scripts tests

run-c2: ## Run c2-core locally (needs a reachable NATS or runs degraded)
	$(VENV)/bin/uvicorn app.main:app --app-dir services/c2-core --host 0.0.0.0 --port 8000

run-sim: ## Run the edge simulator locally
	$(VENV)/bin/python services/sensor-sim/sim.py

clean: ## Remove venv and caches
	rm -rf $(VENV) .pytest_cache **/__pycache__
