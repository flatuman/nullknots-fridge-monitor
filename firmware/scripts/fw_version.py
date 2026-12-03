# PlatformIO pre-script: if FW_VERSION is set in the environment (CI injects
# the git tag), override the compiled firmware version.
Import("env")  # type: ignore  # noqa: F821
import os

ver = os.environ.get("FW_VERSION", "").strip()
if ver:
    env.Append(CPPDEFINES=[("FW_VERSION", env.StringifyMacro(ver))])
    print("FW_VERSION override:", ver)
