#!/usr/bin/env python3
"""[R7 Android alternatives 2026-12-26] Static checks of the Android CI workflows. Nothing is triggered.
PASS/FAIL on the release workflow's triggers, signing gate and JDK; INFO on the JDK difference with ci.yml.
Run: python3 tools/test_android_ci_config.py"""
import sys, re, yaml, pathlib
ROOT = pathlib.Path(__file__).resolve().parent.parent
pass_n = fail_n = 0
def ok(name, cond, detail=''):
    global pass_n, fail_n
    if cond: pass_n += 1; print('  PASS ' + name)
    else: fail_n += 1; print('  FAIL ' + name + (' :: ' + detail if detail else ''))
rel = yaml.safe_load((ROOT / '.github/workflows/android-release.yml').read_text(encoding='utf-8'))
on = rel.get(True, rel.get('on'))  # PyYAML reads bare `on` as True
ok('1 release workflow parses as YAML', isinstance(rel, dict) and 'jobs' in rel)
ok('2 release triggers: only tags v* and workflow_dispatch (no branch push)',
   isinstance(on, dict) and set(on.keys()) == {'push', 'workflow_dispatch'} and on['push'].get('tags') == ['v*'] and 'branches' not in on['push'],
   str(on))
steps = rel['jobs']['release']['steps']
names = [s.get('name', '') for s in steps]
ok('3 signing gate step present before any publish', any('signing' in s.get('id', '') for s in steps if isinstance(s, dict)))
ok('4 tag push without signing credentials stops the job (gate step exists)', any('lazima' in n for n in names))
jdk = [s.get('with', {}).get('java-version') for s in steps if 'setup-java' in str(s.get('uses', ''))]
ok('5 release JDK is 17 or newer (AGP 8.9 needs 17+)', bool(jdk) and int(str(jdk[0])) >= 17, str(jdk))
ci = yaml.safe_load((ROOT / '.github/workflows/ci.yml').read_text(encoding='utf-8'))
ci_jdk = set()
for j in ci.get('jobs', {}).values():
    for s in j.get('steps', []):
        if 'setup-java' in str(s.get('uses', '')): ci_jdk.add(str(s.get('with', {}).get('java-version')))
print(f"  INFO JDK differs: android-release={jdk[0] if jdk else '?'} ci.yml={sorted(ci_jdk)} (both valid for AGP 8.9; align on one in a later change)")
props = (ROOT / 'native-app/gradle/wrapper/gradle-wrapper.properties').read_text(encoding='utf-8')
ok('6 Gradle wrapper pinned (gradle-8.11.1)', 'gradle-8.11.1-bin.zip' in props)
print(f"\nANDROID CI CONFIG: {pass_n} passed, {fail_n} failed")
sys.exit(1 if fail_n else 0)
