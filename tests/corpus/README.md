# Corpus

Real beginner Terraform (`learn-terraform-*`, `terraform-aws-*`) and fresh AI answers (`ai-*`), each in its own folder.
`tests/test_corpus.py` runs every folder through CloudVane and writes `SCORE.md`; `passing.txt` is the ratchet of snippets that go through.
To add one: make a folder with the `.tf`/`.tfvars` files copied unedited (keep relative paths) and a `SOURCE.md` (URL, licence, date, one line).
Only MPL-2.0, MIT, Apache-2.0, BSD, CC0 or Unlicense sources may be copied.
Then run `UPDATE_CORPUS=1 python -m pytest tests/test_corpus.py` and add any new passer to `passing.txt`.
