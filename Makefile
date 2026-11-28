PYTHON ?= python3
COMPOSE ?= docker compose
ETL = $(COMPOSE) run --rm -T etl python -m rfm
BI = $(COMPOSE) exec -T superset /app/.venv/bin/python /app/rfm_superset/bootstrap.py
SLICE = $(if $(AS_OF),--as-of $(AS_OF),)
LOAD = $(if $(OFFLINE),--offline,) $(if $(FIXTURE),--fixture $(FIXTURE),)

.PHONY: setup up data dashboard report test verify demo

setup:
	@$(PYTHON) scripts/setup.py

up:
	$(COMPOSE) --profile tools build etl superset
	$(COMPOSE) up -d --wait clickhouse superset
	$(ETL) ping

data:
	$(ETL) prepare $(LOAD)

dashboard:
	$(BI) install

report:
	$(ETL) report $(SLICE)

test:
	$(COMPOSE) run --rm -T -e CLICKHOUSE_TEST_DATABASE=rfm_test etl python -m pytest -q -p no:cacheprovider

verify:
	$(ETL) verify $(SLICE)
	$(BI) verify $(SLICE)

demo:
	$(MAKE) setup
	$(MAKE) up
	$(MAKE) data
	$(MAKE) dashboard
	$(MAKE) report
	@printf 'Отчёты: %s/output\n' "$$(pwd)"
