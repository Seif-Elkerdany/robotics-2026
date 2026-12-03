import { useEffect, useRef, useState } from 'react'
import { Braces, Download, FolderOpen, RotateCcw, Save, SlidersHorizontal, Table2, Upload } from 'lucide-react'
import { EditableNumber } from './controls'
import { act, command, exportJson, JOINT_NAMES, useStation, type Configuration, type Joint } from './state'
import { Button, Panel, Select } from './ui'

type NumericJoint = Exclude<keyof Joint, 'name'>

export function ConfigurationPanel() {
  const current = useStation(s => s.state!.configuration)
  const theta = useStation(s => s.state!.model.theta)
  const [draft, setDraft] = useState(current)
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { setDraft(current) }, [current])
  const dirty = JSON.stringify(draft) !== JSON.stringify(current)

  const set = (i: number, key: NumericJoint, value: number) => {
    setDraft(previous => ({ ...previous, joints: previous.joints.map((joint, j) => i === j ? { ...joint, [key]: value } : joint) }))
  }
  async function apply(save: boolean) {
    setPending(true)
    setError('')
    try {
      await command(save ? 'config_save' : 'config_apply', { configuration: draft })
    } catch (issue) {
      setError(String((issue as Error).message))
    } finally {
      setPending(false)
    }
  }

  async function load(file: File | undefined) {
    if (!file) return
    try {
      const data = JSON.parse(await file.text()) as Configuration
      if (data.version !== 1 || !Array.isArray(data.joints) || data.joints.length !== 5) throw new Error('Choose a station configuration JSON file.')
      for (const joint of data.joints) if (!current.joints.some(entry => entry.name === joint.name))
        throw new Error('Imported joint names do not match the arm.')
      await command('config_apply', { configuration: data })
      setError('')
    } catch (issue) {
      setError((issue as Error).message)
    }
  }

  const dhFields = [
    ['a', 'a · cm'], ['alpha', 'α · °'], ['d', 'd · cm'], ['offset', 'θ offset · °'],
    ['joint_min', 'Min · °'], ['joint_max', 'Max · °'],
  ] as const
  const calibration = [
    ['zero', 'Zero · °'], ['servo_min', 'Servo min · °'], ['servo_max', 'Servo max · °'],
    ['home', 'Home · °'], ['velocity', 'Velocity · °/s'], ['acceleration', 'Accel. · °/s²'],
  ] as const

  return <div className="stack configuration-stack">
    <Panel title="Denavit–Hartenberg table" icon={<Table2 size={17} />}
      action={<span className={dirty ? 'dirty-state' : 'metadata muted'}>{dirty ? 'Unsaved changes' : 'Standard DH'}</span>}>
      <div className="table-scroll"><table className="data-table config-table">
        <thead><tr><th scope="col">Joint</th>{dhFields.slice(0, 4).map(([key, label]) => <th scope="col" key={key}>{label}</th>)}
          <th scope="col">Current θ · °</th>{dhFields.slice(4).map(([key, label]) => <th scope="col" key={key}>{label}</th>)}</tr></thead>
        <tbody>{draft.joints.map((joint, i) => <tr key={joint.name}>
          <th scope="row"><span className="row-number">{i + 1}</span> {JOINT_NAMES[i]}</th>
          {dhFields.map(([key, label], column) => <Cells key={key} index={i} showAngle={column === 4} angle={theta[i]}
            label={label} value={joint[key]} change={value => set(i, key, value)} />)}
        </tr>)}</tbody>
      </table></div>
      <div className="geometry-fields">
        <label>Tool length · cm <EditableNumber label="Tool length" value={draft.tool_length_cm} onCommit={value => setDraft({ ...draft, tool_length_cm: value })} /></label>
        <label>Pen offset · ° <EditableNumber label="Pen offset" value={draft.pen_offset_deg} onCommit={value => setDraft({ ...draft, pen_offset_deg: value })} /></label>
        <label>TCP floor · cm <EditableNumber label="TCP floor" value={draft.floor_cm} onCommit={value => setDraft({ ...draft, floor_cm: value })} /></label>
      </div>
      <div className="configuration-actions">
        <Button variant="primary" disabled={pending || !dirty} onClick={() => void apply(false)}>Apply changes</Button>
        <Button disabled={pending} onClick={() => void apply(true)}><Save size={15} /> Save</Button>
        <Button onClick={() => void act('config_load')}><FolderOpen size={15} /> Load saved</Button>
        <Button variant="ghost" onClick={() => input.current?.click()}><Upload size={15} /> Import</Button>
        <Button variant="ghost" onClick={() => exportJson('arm-station-configuration.json', draft)}><Download size={15} /> Export</Button>
        <Button variant="ghost" onClick={() => void act('config_restore')}><RotateCcw size={15} /> Restore original</Button>
        <input ref={input} hidden type="file" aria-label="Import configuration JSON" accept=".json,application/json"
          onChange={event => { void load(event.target.files?.[0]); event.target.value = '' }} />
      </div>
      {error && <p className="inline-error config-error" role="alert">{error}</p>}
    </Panel>
    <Panel title="Servo calibration" icon={<SlidersHorizontal size={17} />} action={<span className="muted metadata">θ = (servo − zero) × direction + offset</span>}>
      <div className="table-scroll"><table className="data-table config-table calibration-table">
        <thead><tr><th scope="col">Joint</th><th scope="col">Direction</th>{calibration.map(([key, label]) => <th scope="col" key={key}>{label}</th>)}</tr></thead>
        <tbody>{draft.joints.map((joint, i) => <tr key={joint.name}>
          <th scope="row">{JOINT_NAMES[i]}</th>
          <td><Select label={JOINT_NAMES[i] + ' servo direction'} value={String(joint.direction)}
            options={[[ '1', '+1' ], [ '-1', '−1' ]]} onChange={value => set(i, 'direction', Number(value))} /></td>
          {calibration.map(([key, label]) => <td key={key}><EditableNumber label={JOINT_NAMES[i] + ' ' + label}
            value={joint[key]} onCommit={value => set(i, key, value)} /></td>)}
        </tr>)}</tbody>
      </table></div>
    </Panel>
  </div>
}

function Cells({ index, showAngle, angle, label, value, change }: {
  index: number; showAngle: boolean; angle: number; label: string; value: number; change: (value: number) => void
}) {
  return <>{showAngle && <td className="angle-cell">{angle.toFixed(2)}</td>}
    <td><EditableNumber label={JOINT_NAMES[index] + ' ' + label} value={value} onCommit={change} /></td></>
}

export function Matrices() {
  const telemetry = useStation(s => s.state!.preview ?? s.state!.model)
  const [kind, setKind] = useState('end')
  const [joint, setJoint] = useState('0')
  const matrix = kind === 'end' ? telemetry.end : (kind === 'local' ? telemetry.local : telemetry.frames)[Number(joint)]
  return <Panel title="Transform matrices" icon={<Braces size={17} />}>
    <div className="matrix-body">
      <div className="matrix-selects">
        <Select value={kind} onChange={setKind} label="Matrix type" options={[['end', 'TCP transform'], ['local', 'Individual'], ['cumulative', 'Cumulative']]} />
        {kind !== 'end' && <Select label="Matrix joint" value={joint} onChange={setJoint} options={JOINT_NAMES.map((name, i) => [String(i), name])} />}
      </div>
      <div className="matrix" aria-label="Homogeneous transformation matrix">
        {matrix.flat().map((value, index) => <span key={index} className={index % 4 === 3 && index < 12 ? 'matrix-position' : ''}>{Math.abs(value) < 0.0005 ? '0.000' : value.toFixed(3)}</span>)}
      </div>
      <div className="direction-row"><span>Pen direction</span><code>{telemetry.direction.map(value => value.toFixed(3)).join(', ')}</code></div>
    </div>
  </Panel>
}
