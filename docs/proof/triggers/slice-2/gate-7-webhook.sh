#!/usr/bin/env bash
# Slice 2 QA, the generic webhook: gate 7 of triggers design 14. The delivery log gives, for each
# delivery the proof sent, the trigger it matched and what happened. The proof checks a line for
# every delivery it sent, except a 404 for an address no trigger has, which the design logs nowhere.
#
# It sends the deliveries of gate-5-webhook.sh in a world of its own, and exits 1 when a check
# tagged 7 or setup fails. Its output goes to gate-7-webhook.log beside it.
#
#   bash docs/proof/triggers/slice-2/gate-7-webhook.sh
PROOF_NAME=gate-7-webhook GATES=${GATES:-setup 7} exec bash "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/gate-5-webhook.sh"
