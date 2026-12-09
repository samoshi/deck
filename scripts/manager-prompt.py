# Prints MANAGER_PROMPT from src/main/managers.ts, for resume-manager.sh.
import json, re, sys
source = open(sys.argv[1], encoding="utf-8").read()
body = re.search(r"MANAGER_PROMPT = \[(.*?)\]\.join", source, re.S).group(1)
print(" ".join(json.loads("[" + body.rstrip().rstrip(",") + "]")))
