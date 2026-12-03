# Drawing and kinematics

Use the shape CLI to generate a geometric drawing, the [station](STATION.md#teach--repeat) to simulate and replay waypoints, or [terminal teaching](KEYBOARD_CONTROL.md) to record physical joint poses. The teaching workflows record servo positions. Shape planning starts with positions on paper and uses inverse kinematics to find the servo angles.

## Frames and transforms

The base frame origin is on the modeled ground under the base yaw axis. X points forward, Y points left when looking forward from behind the arm, and Z points up. Distances are in centimeters. The tool center point (TCP) is the pen tip. A pen angle of 180° from vertical up points straight down.

The arm uses **standard Denavit–Hartenberg (DH)** transforms. Each joint contributes a 4×4 homogeneous matrix. Multiply the matrices in joint order, then apply the fixed pen transform.

```text
A_i = Rz(theta_i) · Tz(d_i) · Tx(a_i) · Rx(alpha_i)
T_base_tcp = A_1 @ A_2 @ A_3 @ A_4 @ A_5 @ T_pen
theta_i = (servo_i − zero_i) × direction_i + offset_i
```

`a_i` is the signed common-normal distance along the row's X axis. `d_i` is the signed displacement along the previous frame's Z axis. `alpha_i` is the twist about the row's X axis, and `theta_i` is the rotation about the previous frame's Z axis. The fixed tool transform rotates by the pen offset, then extends along the tool X axis. The TCP position is the translation column's first three entries. The pen direction is the first column of the rotation block.

## DH table and pivot measurements

Edit `dh.rows` in [arm_geometry.json](../config/arm_geometry.json). DH rows are numbered 1–5. Firmware commands use servo indices 0–4 for the same joints.

| DH row | `a_cm` | `alpha_deg` | `d_cm` | Where to measure |
|---|---:|---:|---:|---|
| 1 Base yaw | 0 | −90 | 13 | Horizontal common normal from the yaw axis to the shoulder axis for `a`, and paper-to-shoulder-axis height for `d`. The zero offset is provisional. The 13 cm height is a photo estimate. |
| 2 Shoulder pitch | 13 | 0 | 0 | Perpendicular shoulder-to-elbow pivot spacing for `a`, and offset along the shoulder axis for `d`. The current axial offset is zero. |
| 3 Elbow pitch | 0 | 90 | 0 | Common normal to the wrist-roll axis for `a`, and offset along the elbow axis for `d`. Both start at zero. |
| 4 Wrist roll | 0 | −90 | 12.5 | Common normal to the wrist-pitch axis for `a`, and span along the wrist-roll axis for `d`. The starting span uses 9 cm plus 3.5 cm from elbow to tilt. |
| 5 Wrist pitch | 0 | 0 | 0 | Frame 5 is at the tilt pivot. If you relocate it, remeasure row 5 and the tool length from the new origin. |

The handwritten sketch supplied the row notation and joint sequence. The running table puts the base height in row 1's `d_cm`, the upper link in row 2's `a_cm`, and the forearm span in row 4's `d_cm`. The pen uses a separate tool transform. `dh.tool_length_cm` is **17.5 cm**, from 10.5 cm pivot-to-grip plus 7 cm grip-to-tip. Use the installed pivot axes and pen when remeasuring the arm.

| Joint | Servo reference (°) | Direction | DH offset (°) | Baseline reference key |
|---|---:|---:|---:|---|
| Base yaw | 90 | +1 | 0 | `base_center_deg` |
| Shoulder pitch | 150 | −1 | −90 | `shoulder_up_deg` |
| Elbow pitch | 15 | +1 | 90 | `elbow_inline_deg` |
| Wrist roll | 90 | +1 | 0 | `twist_deg` |
| Wrist pitch | 90 | −1 | −90 | `wrist_inline_deg` |

A kinematic reference can lie outside the [operating range](CONTEXT.md#joints). The baseline directions, offsets, and row twists for the CLI live in [planning/dh.py](../robotics_arm/planning/dh.py). The closed-form CLI solver expects the listed twist sequence and holds wrist roll at `twist_deg`. The station can edit calibration independently and uses a bounded numerical inverse when the active configuration or pose requires it.

## Plan one shape or a batch

From the repository root, run the Windows commands below. With `--dry`, the script reports joint ranges, move count, and example commands without opening a serial or TCP connection.

```powershell
.\venv\Scripts\python.exe draw.py --dry --offset -1.5 0 line 0 -3 0 3
.\venv\Scripts\python.exe draw.py --dry --offset -1.9 0 --shape square 0 -3 1 --shape triangle 0 -1 1 --shape circle 0 1 0.5 --shape rect 0 3 1.2 0.8
```

| Shape | Parameters | Definition |
|---|---|---|
| `line` | `X1 Y1 X2 Y2` | Start and end relative to the shape origin |
| `square` | `SIDE` | Centered square |
| `triangle` | `SIDE` | Centered equilateral triangle |
| `circle` | `RADIUS` | Centered circle approximated with 64 edges |
| `rect` or `rectangle` | `WIDTH HEIGHT` | Width along Y, height along X |
| `polygon` | `SIDES RADIUS` | Regular polygon with at least three sides, using the center-to-vertex radius |

Use positive sizes and integer polygon side counts. Supply either one positional shape or repeated `--shape SHAPE DX DY PARAMS` options. Individual `DX DY` offsets are added to the whole plan's `--offset DX DY`. `--center BASE SHOULDER ELBOW TILT` specifies the servo pose that establishes the drawing origin and pen angle. The default `90 120 113.5 53.5` puts the modeled tip near `(20.81, 0, −0.43)` cm with a 165° pen angle. The CLI uses the Z of this reference pose as its drawing plane. The simulator's visible A4 plane is at Z = 0.

## How a plan reaches the arm

1. The planner samples each stroke and raised transfer at intervals of at most 0.2 cm in XY. It adds a raised approach, a drop, and a lift. The baseline `lift_cm` is 1.0 cm above the drawing plane and `press_cm` is 0.05 cm below it in the mathematical plan.
2. It stacks every waypoint into one NumPy array and applies batched inverse kinematics. If any waypoint violates reach or joint limits, planning stops before sending a command.
3. It rounds poses to firmware command precision and computes speed commands. In live mode it sends `V` and `A` through the local TCP bridge and waits for each reply. The first move uses the firmware's current speed. The firmware can refuse a move because of range, enable state, or its gravity load guard.

NumPy performs the planning on the CPU. The repository has no PyTorch backend or GPU benchmark. Serial commands and physical movement run in order even when the shapes are solved in one batch. The reachable drawing area depends on the arm's geometry, angle limits, and pen orientation.

## Rechecking physical calibration

1. Measure pivot centers, tool length, servo directions, and reference angles on the installed assembly. Keep the arm supported and check each motion in free air using the [hardware start-up procedure](CONTEXT.md#start-up-and-shut-down-pen-glued).
2. Update the baseline JSON for CLI drawing or the active station configuration for the simulator. Run the model check below to see example forward poses and inverse round trips.
3. Compare computed TCP positions with the actual tip at several poses. Check a small lift in free air. The previous physical test pressed down during a modeled lift, and a base sweep drew a shorter line than predicted. These discrepancies remain open.
4. After the real motion matches, establish the physical paper height and origin. Keep the pen unloaded while checking reach and clearances. The [hardware guide](CONTEXT.md#known-problems-and-next-steps) records the contact observations and limits of the earlier calibration.

```powershell
.\venv\Scripts\python.exe kinematics.py
```

`drawing_calib.json` is a log from the earlier radial contact experiment. The current planner reads the baseline DH JSON and the draw command's `--center` pose.

## Send a verified plan through the bridge

Use live mode after checking physical lift, drawing height, reach, and
clearance. Close the station's Arduino connection, open the bridge on the
arm's USB port, and enable joints 0–4 with the
[hardware start-up procedure](CONTEXT.md#start-up-and-shut-down-pen-glued).
The drawing CLI expects the bridge at its default localhost port 8765.
Start it in one terminal.

```powershell
.\venv\Scripts\python.exe -m robotics_arm.control.bridge COM5
```

In a second terminal, read the stored position, enabled joints, and load.

```powershell
.\venv\Scripts\python.exe -m robotics_arm.cli.send "P" "T"
```

Check that the gripper is released. The CLI sends the configured
`gripper_deg` value with each six-angle `A` command. The firmware expects
this value to match the released gripper's stored angle. Use the same
calibrated `--center` and offsets when repeating a verified dry run without
`--dry`. Observe the first raised approach and keep the arm supported for
release. The CLI stops advancing the plan if the firmware refuses a move.
