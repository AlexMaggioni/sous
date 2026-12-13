// A connector that writes a JSON answer after a byte order mark on stdout and exits with 0.
process.stdout.write(`﻿${JSON.stringify({ deliveries: [], cursor: "1" })}`, () => process.exit(0));
