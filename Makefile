PYTHON ?= python3
COMPOSE ?= docker compose
ETL = $(COMPOSE) run --rm -T etl python -m rfm
SLICE = $(if $(AS_OF),--as-of $(AS_OF),)
LOAD = $(if $(OFFLINE),--offline,) $(if $(FIXTURE),--fixture $(FIXTURE),)

.PHONY: setup up data report web-data test verify demo

setup:
	@$(PYTHON) scripts/setup.py

up:
	$(COMPOSE) --profile tools build etl
	$(COMPOSE) up -d --wait clickhouse
	$(ETL) ping

data:
	$(ETL) prepare $(LOAD)

report:
	$(ETL) report $(SLICE)

web-data:
	$(ETL) python -m rfm.web_export

test:
	$(COMPOSE) run --rm -T -e CLICKHOUSE_TEST_DATABASE=rfm_test etl python -m pytest -q -p no:cacheprovider

verify:
	$(ETL) verify $(SLICE)

demo:
	$(MAKE) setup
	$(MAKE) up
	$(MAKE) data
	$(MAKE) report
	@printf 'Отчёты: %s/output\n' "$$(pwd)"
