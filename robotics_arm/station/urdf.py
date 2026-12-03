"""Generate the renderer's joint hierarchy directly from the active DH configuration."""
import math
from xml.etree.ElementTree import Element, SubElement, tostring


def make_urdf(configuration):
    robot = Element("robot", {"name": "drawing_arm"})
    parent = "paper"
    SubElement(robot, "link", {"name": parent})
    for row in configuration.joints:
        rotor, frame = f"{row.name}_rotor", f"{row.name}_frame"
        SubElement(robot, "link", {"name": rotor})
        SubElement(robot, "link", {"name": frame})
        joint = SubElement(robot, "joint", {"name": row.name, "type": "continuous"})
        SubElement(joint, "parent", {"link": parent})
        SubElement(joint, "child", {"link": rotor})
        SubElement(joint, "axis", {"xyz": "0 0 1"})
        fixed = SubElement(robot, "joint", {"name": f"{row.name}_offset", "type": "fixed"})
        SubElement(fixed, "parent", {"link": rotor})
        SubElement(fixed, "child", {"link": frame})
        SubElement(fixed, "origin", {"xyz": f"{row.a} 0 {row.d}", "rpy": f"{math.radians(row.alpha)} 0 0"})
        parent = frame
    tool = configuration.tool_length_cm
    angle = math.radians(configuration.pen_offset_deg)
    SubElement(robot, "link", {"name": "tcp"})
    fixed = SubElement(robot, "joint", {"name": "pen_tip", "type": "fixed"})
    SubElement(fixed, "parent", {"link": parent})
    SubElement(fixed, "child", {"link": "tcp"})
    SubElement(fixed, "origin", {"xyz": f"{tool * math.cos(angle)} {tool * math.sin(angle)} 0",
                                 "rpy": f"0 0 {angle}"})
    return tostring(robot, encoding="unicode")
