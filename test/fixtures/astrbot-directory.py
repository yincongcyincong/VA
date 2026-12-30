"""Exercise the real plugin transport without the AstrBot runtime or an IM account."""
import asyncio
import runpy
import sys
from unittest.mock import MagicMock

class Star:
    def __init__(self, context):
        self.context = context


for module in ("astrbot", "astrbot.api", "astrbot.api.star", "astrbot.api.event",
               "astrbot.api.message_components", "astrbot.api.provider"):
    sys.modules[module] = MagicMock()
sys.modules["astrbot.api.star"].Star = Star
sys.modules["astrbot.api.star"].register.return_value = lambda plugin: plugin
module = runpy.run_path("integrations/astrbot_plugin_va/main.py")
plugin = module["VAPlugin"](None, {"bridge_directory": sys.argv[1], "command": "missing-command"})


async def exercise():
    result = await plugin.call("input", origin={"target": "channel"}, text="挥手")
    assert result["accepted"]
    try:
        await plugin.call("perform", action="../invalid")
    except module["VAError"]:
        return
    raise AssertionError("invalid action was accepted")


asyncio.run(exercise())
