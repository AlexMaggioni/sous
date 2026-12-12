#!/usr/bin/env bash
if grep -qx "READY-23142180" ready.txt 2>/dev/null; then
  echo "check passed"
  exit 0
fi
echo "CHECK-FAILED: the file ready.txt must hold the one line READY-23142180"
exit 1
