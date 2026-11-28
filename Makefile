PYTHON ?= python3
COMPOSE ?= docker compose
CONFIG ?= analysis/monthly.toml
ETL = $(COMPOSE) run --rm -T etl python
SLICE = $(if $(AS_OF),--as-of $(AS_OF),)
LOAD = $(if $(OFFLINE),--offline,) $(if $(FIXTURE),--fixture $(FIXTURE),$(if $(CONFIG),--config $(CONFIG)))

.PHONY: setup up data report web-data test test-web verify demo

setup:
	@$(PYTHON) scripts/setup.py

up:
	$(COMPOSE) --profile tools build etl
	$(COMPOSE) up -d --wait clickhouse
	$(ETL) -m rfm ping

data:
	$(ETL) -m rfm prepare $(LOAD)

report:
	$(ETL) -m rfm report $(SLICE)

web-data:
	$(ETL) -m rfm.web_export

test:
	$(COMPOSE) run --rm -T -e CLICKHOUSE_TEST_DATABASE=rfm_test etl python -m pytest -q -p no:cacheprovider

test-web:
	cd frontend && npm test

verify:
	$(ETL) -m rfm verify $(SLICE)

demo:
	$(MAKE) setup
	$(MAKE) up
	$(MAKE) data
	$(MAKE) report
	$(MAKE) web-data
	@printf 'Отчёты: %s/output\n' "$$(pwd)"
