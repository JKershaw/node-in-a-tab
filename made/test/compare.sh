#!/bin/sh
# sh test/compare.sh path/to/node-24.24.0: runs each of test/programs in a tab and with the real Node, and says whether both do the same
cd "$(dirname "$0")/.." && COMPARE="$1" node tools/try.cjs $(ls -d test/programs/* | grep -v -e json -e txt)
