.PHONY: test lenses demo

PYTHON ?= python3
DRAW_SCRIPT := plugins/entropy-swarm/skills/entropy-swarm/scripts/draw_entropy.py

test:
	$(PYTHON) -m unittest discover -s tests -v

lenses:
	$(PYTHON) $(DRAW_SCRIPT) --mode lenses

demo:
	$(PYTHON) $(DRAW_SCRIPT) --mode brainstorm --workers 3 --lenses economist,anthropologist,outlier --level high --seed 421337
