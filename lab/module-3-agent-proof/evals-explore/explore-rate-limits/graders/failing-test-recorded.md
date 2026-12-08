---
# The record lists at least one find whose test failed when it was recorded
# (`find --test` only records a find whose test fails).
type: regex
target: { source: file, path: exploration.md }
pattern: '\| failing test \|'
---
