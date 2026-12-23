#!/bin/sh
cd "$1/server"
run() { # $1 label, $2 FAKE_NOW, $3 TZ
  if [ -n "$3" ]; then export TZ="$3"; else unset TZ; fi
  FAKE_NOW="$2" node ../node_modules/vitest/vitest.mjs run --config vitest.fake.config.ts --reporter=json --outputFile="$OUT/fake-$1.json" > /dev/null 2>&1
  node -e "const r=JSON.parse(require('fs').readFileSync(process.argv[1],'utf8'));const bad=r.testResults.flatMap(f=>f.assertionResults.filter(a=>a.status==='failed').map(a=>f.name.split(/[\\\\/]/).pop()+' › '+a.fullName+' :: '+(a.failureMessages[0]||'').split('\n')[0].slice(0,200)));console.log(JSON.stringify({label:process.argv[2],fake_now:process.argv[3],tz:process.argv[4]||null,total:r.numTotalTests,passed:r.numPassedTests,failed:r.numFailedTests,failures:bad}))" "$OUT/fake-$1.json" "$1" "$2" "$3" >> "$OUT/faketime.jsonl"
}
OUT="$2"
run sat-night 2027-01-16T21:30:00Z ""
run nye 2026-12-31T21:59:58Z ""
run dst-spring 2027-03-28T00:59:58Z ""
run dst-autumn 2027-10-31T00:30:00Z ""
run far-future 2031-07-05T10:00:00Z ""
run past 2024-02-29T10:00:00Z ""
run tz-la "" "America/Los_Angeles"
run tz-kiritimati 2027-01-11T10:30:00Z "Pacific/Kiritimati"
echo done
