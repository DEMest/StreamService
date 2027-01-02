"""Длительная проверка сетки на отдельном эмуляторе и работающем стенде."""
import argparse
import asyncio
import os
from pathlib import Path
import subprocess
import time

package = "ru.ligalive.android.release.demo.ci"
root = Path(__file__).resolve().parent
apk = root / "apps/liga-live/build/outputs/apk"
adb = str(Path(os.environ["ANDROID_HOME"]) / "platform-tools/adb")


def command(*args):
  return subprocess.check_output([adb, *args], text=True).strip()


async def run(mode, minutes):
  # При обрыве закрываем и keep-alive соединения. Сам стенд продолжает работать.
  connections = set()
  offline = False

  async def copy(reader, writer):
    while chunk := await reader.read(65536):
      writer.write(chunk)
      await writer.drain()

  async def relay(reader, writer):
    connections.add(writer)
    try:
      if offline:
        return
      source, target = await asyncio.open_connection("127.0.0.1", 3101)
      try:
        tasks = [asyncio.create_task(copy(reader, target)), asyncio.create_task(copy(source, writer))]
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for task in tasks:
          task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)
      finally:
        target.close()
    finally:
      connections.discard(writer)
      writer.close()

  server = await asyncio.start_server(relay, "127.0.0.1", 0)
  port = server.sockets[0].getsockname()[1]
  async with server:
    command("reverse", "--no-rebind", "tcp:3101", f"tcp:{port}")
    logs = None
    try:
      logs = await asyncio.create_subprocess_exec(adb, "logcat", "-T", "1", "-v", "raw", "-s",
        "LigaLoad:I", stdout=asyncio.subprocess.PIPE)
      player = await asyncio.create_subprocess_exec(adb, "shell", "am", "instrument", "-w",
        "-e", "class", "ru.ligalive.android.PlayerDemoTest#liveGridQualityAndRecovery",
        "-e", "playerMode", mode, "-e", "loadMinutes", str(minutes),
        package + ".test/androidx.test.runner.AndroidJUnitRunner", stdout=asyncio.subprocess.PIPE)
      result = asyncio.create_task(player.communicate())
      start = time.monotonic()
      next_cut = iter([120000, 1020000])
      cut = next(next_cut)
      samples = 0
      resume = None
      stalled = False
      rendered = dropped = 0
      memory = []
      cpu = []
      while not result.done():
        if time.monotonic() - start > minutes * 60 + 120:
          raise TimeoutError("Не завершилась проверка сетки")
        try:
          line = (await asyncio.wait_for(logs.stdout.readline(), 2)).decode().strip()
        except asyncio.TimeoutError:
          continue
        if not line:
          raise RuntimeError("Потеряно подключение к logcat")
        if line.startswith("first_frame_ms "):
          print(mode, line, flush=True)
          continue
        if not line.split()[0].isdigit():
          continue
        elapsed = int(line.split()[0])
        if samples == 0 and elapsed > 15000:
          continue
        samples += 1
        print(mode, line, flush=True)
        _, usage, pss, *frames = line.split()
        memory.append(int(pss))
        cpu.append(int(usage))
        active = True
        for frame in frames:
          shown, lost, state = frame.split(":")
          rendered += int(shown)
          dropped += int(lost)
          active &= state == "ok" and int(shown) > 0
        if resume is not None:
          if elapsed <= resume:
            stalled |= not active
          elif active:
            if not stalled:
              raise RuntimeError("Обрыв не подтверждён")
            print(mode, "recovered_ms", elapsed - resume, flush=True)
            resume = None
        if cut and elapsed >= cut and cut + 90000 < minutes * 60000:
          offline = True
          for connection in list(connections):
            connection.close()
          print(mode, "offline", elapsed, flush=True)
          await asyncio.sleep(35)
          offline = False
          resume = elapsed + 35000
          stalled = False
          print(mode, "online", resume, flush=True)
          cut = next(next_cut, None)
      output = (await result)[0].decode()
      print(output, flush=True)
      if "OK (1 test)" not in output or samples < minutes * 8 or resume is not None:
        raise RuntimeError("Неполный прогон " + mode)
      print(mode, "samples", samples, "mean_cpu", round(sum(cpu) / samples, 1),
        "peak_pss_kib", max(memory), "rendered", rendered, "dropped", dropped, flush=True)
    finally:
      if logs and logs.returncode is None:
        logs.terminate()
        await logs.wait()
      command("reverse", "--remove", "tcp:3101")


async def main():
  parser = argparse.ArgumentParser(description=__doc__)
  parser.add_argument("--minutes", type=int, default=32, choices=range(1, 61))
  parser.add_argument("--mode", choices=["single", "composite", "both"], default="both")
  args = parser.parse_args()
  if command("shell", "getprop", "ro.kernel.qemu") != "1":
    raise RuntimeError("Нужен тестовый эмулятор")
  installed = command("shell", "pm", "list", "packages").splitlines()
  if any("package:" + name in installed for name in (package, package + ".test")):
    raise RuntimeError("Тестовый пакет уже установлен")
  added = []
  try:
    for name, file in [(package, "releaseCheck/liga-live-releaseCheck.apk"),
                       (package + ".test", "androidTest/releaseCheck/liga-live-releaseCheck-androidTest.apk")]:
      command("install", "-t", str(apk / file))
      added.append(name)
    for mode in (["single", "composite"] if args.mode == "both" else [args.mode]):
      await run(mode, args.minutes)
  finally:
    for name in reversed(added):
      command("uninstall", name)


if __name__ == "__main__":
  asyncio.run(main())
