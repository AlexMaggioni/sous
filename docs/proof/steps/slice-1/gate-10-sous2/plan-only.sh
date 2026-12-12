#!/usr/bin/env bash
if [ -e "$SOUS_PROJECT/.sous/plan-only" ]; then echo "PLAN-ONLY: no turn"; exit 1; fi
echo "setup passed"
