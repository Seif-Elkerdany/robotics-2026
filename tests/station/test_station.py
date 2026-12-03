import asyncio
import math
from unittest.mock import Mock
from xml.etree import ElementTree

from fastapi.testclient import TestClient
import numpy as np
import pytest

from robotics_arm.planning import kinematics
from robotics_arm.station.api import create_app
from robotics_arm.station.hardware import ArduinoArm
from robotics_arm.station.model import Configuration, Model, original_configuration
from robotics_arm.station.recordings import make_waypoint, plan_trajectory
from robotics_arm.station.session import Station, WATCHDOG_SECONDS
from robotics_arm.station.urdf import make_urdf


@pytest.fixture
def model():
    geometry = kinematics.load_geometry()
    return Model(original_configuration(geometry), geometry)


def test_forward_reference_and_calibration(model):
    radius = 13 * math.sin(math.radians(15)) + 12.5 + 17.5
    height = 13 + 13 * math.cos(math.radians(15))
    tip = model.telemetry([90, 135, 90, 90, 90])
    np.testing.assert_allclose(tip["tcp"], [radius, 0, height], atol=1e-9)
    np.testing.assert_allclose(tip["theta"], [0, -75, 165, 0, -90])
    np.testing.assert_allclose(tip["direction"], [1, 0, 0], atol=1e-9)
    np.testing.assert_allclose(np.linalg.multi_dot(tip["local"]), tip["frames"][-1], atol=1e-9)


def test_inverse_consistency_and_joint_limits(model):
    q = np.array([91., 126., 110., 90., 59.])
    shift = np.array([0.12, 0, 0.06])
    tip = model.evaluate(q)[-1]
    solved = model.inverse(tip[:3, 3] + shift, q)
    np.testing.assert_allclose(model.evaluate(solved)[-1][:3, 3], tip[:3, 3] + shift, atol=1e-9)
    with pytest.raises(ValueError, match="outside"):
        model.validate_motion([90, 99, 110, 90, 59])
    with pytest.raises(ValueError):
        model.inverse([500, 0, 300], q)
    with pytest.raises(ValueError):
        model.validate_motion([90, 135, 90, float("nan"), 90])


def test_joint_and_cartesian_plan_follow_interpolation(model):
    q = np.array([90., 126., 110., 90., 59.])
    point = make_waypoint(model, q + [0, 0, 1, 0, 1], "Corner", dwell=0.2)
    segments, curve = plan_trajectory(model, q, [point], "joint", 1)
    np.testing.assert_allclose(curve[-1], point.tcp)
    assert len(curve) >= 2 and segments[-1].dwell == 0.2
    segments, curve = plan_trajectory(model, q, [point], "cartesian", 1)
    np.testing.assert_allclose(curve[-1], point.tcp)
    assert segments[-1].duration > 0
    assert model.duration(q, q + 4, 5) > model.duration(q, q + 4, 30)


def test_urdf_uses_active_dh(model):
    root = ElementTree.fromstring(make_urdf(model.config))
    assert len(root.findall("./joint[@type='continuous']")) == 5
    shoulder = root.find("./joint[@name='shoulder_offset']/origin")
    assert float(shoulder.get("xyz").split()[0]) == model.config.joints[1].a
    assert root.find("./joint[@name='pen_tip']/child").get("link") == "tcp"


def test_watchdog_does_not_resume_on_reconnect(tmp_path):
    async def run():
        now = [50.]
        station = Station(tmp_path, clock=lambda: now[0])
        client = station.connect_client()
        await station.dispatch(client, "jog", {"key": "a"})
        now[0] += WATCHDOG_SECONDS + 0.01
        await station.tick()
        assert not station.enabled and not station.motion and not station.jog
        assert "watchdog" in station.message
        await station.dispatch(station.connect_client(), "heartbeat", {})
        assert not station.enabled
    asyncio.run(run())


def test_persistence_and_hardware_failure(tmp_path):
    async def run():
        station = Station(tmp_path)
        client = station.connect_client()
        q = station.q.copy()
        data = station.model.config.model_dump()
        data["joints"][1]["a"] += 0.3
        await station.dispatch(client, "config_save", {"configuration": data})
        np.testing.assert_equal(station.q, q)
        await station.dispatch(client, "record", {"name": "Test point"})
        await station.dispatch(client, "save_recording", {"name": "Sample"})
        restored = Station(tmp_path)
        assert restored.model.config == Configuration.model_validate(data)
        assert restored.recordings[0].waypoints[-1].name == "Test point"
        fake = Mock()
        restored.mode, restored.device = "hardware", fake
        await restored.serial_failure(OSError("port unplugged"))
        fake.close.assert_called_once()
        assert not restored.enabled and restored.device is None and restored.phase == "stopped"
    asyncio.run(run())


def test_serial_protocol_preserves_gripper(monkeypatch):
    board = Mock()
    board.send.side_effect = lambda command, **kwargs: (
        "POS 90.0 135.0 90.0 90.0 90.0 90.0 EN 000000 GUARD 1" if command == "P" else "OK"
    )
    monkeypatch.setattr("robotics_arm.station.hardware.Arm", lambda *a, **k: board)
    from threading import Event
    device = ArduinoArm("COM5", 115200)
    assert [call.args[0] for call in board.send.call_args_list] == ["P"]
    device.enable([90, 135, 90, 90, 90], Event())
    device.move([90, 135, 90, 90, 90], [91, 135, 90, 90, 90], 0.5, Event())
    commands = [call.args[0] for call in board.send.call_args_list]
    assert "E" not in commands and not any(line.startswith("E 5") for line in commands)
    assert commands[-1] == "A 91.00 135.00 90.00 90.00 90.00 90.00"
    device.stop()
    board.s.write.assert_called_once_with(b"!")


def test_selecting_hardware_requires_explicit_enable(tmp_path, monkeypatch):
    board = Mock()
    board.status.return_value = ([90., 135., 90., 90., 90.], 90., "000000")
    monkeypatch.setattr("robotics_arm.station.session.ArduinoArm", lambda *args: board)

    async def run():
        station = Station(tmp_path)
        client = station.connect_client()
        await station.dispatch(client, "connection", {"mode": "hardware", "port": "SIMULATED", "baud": 115200})
        assert station.mode == "hardware" and not station.enabled
        assert station.snapshot()["measured"] is None
        board.enable.assert_not_called()
        board.move.assert_not_called()
        with pytest.raises(ValueError, match="enable"):
            await station.dispatch(client, "home", {})
        await station.dispatch(client, "enable", {"enabled": True})
        board.enable.assert_called_once()
        await station.disconnect_client(client)
        assert not station.enabled
        board.stop.assert_called_once()

    asyncio.run(run())


def test_websocket_rejects_invalid_or_stale_commands(tmp_path):
    with TestClient(create_app(tmp_path)) as client:
        assert client.get("/api/state").json()["mode"] == "simulation"
        with client.websocket_connect("/ws") as socket:
            socket.send_json({"seq": 1, "action": "move", "payload": {"servos": [90, 25, 90, 90, 90]}})
            messages = [socket.receive_json() for _ in range(2)]
            assert any(row.get("type") == "error" and "outside" in row["message"] for row in messages)
            socket.send_json({"seq": 1, "action": "home"})
            while (reply := socket.receive_json())["type"] == "state":
                pass
            assert "stale" in reply["message"]
