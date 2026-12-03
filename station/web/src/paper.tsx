import { memo } from 'react'
import { File } from 'lucide-react'
import type { Vec3 } from './state'

export const A4_PAPER = {
  // The repo's saved drawing pose puts the tip approximately 20.8 cm forward.
  centerX: 20.8,
  centerY: 0,
  z: 0,
  depth: 21.0,
  width: 29.7,
  contactTolerance: 0.1,
} as const

export const PAPER_CONTACT_COLORS = {
  outside: '#ff8c4d',
  above: '#4d93c8',
  contact: '#2eaf77',
  below: '#dd6455',
} as const

type PaperStatus = keyof typeof PAPER_CONTACT_COLORS

export function paperContact([x, y, z]: Vec3) {
  const gap = z - A4_PAPER.z
  const inside = Math.abs(x - A4_PAPER.centerX) <= A4_PAPER.depth / 2
    && Math.abs(y - A4_PAPER.centerY) <= A4_PAPER.width / 2
  const status: PaperStatus = !inside ? 'outside' : gap > A4_PAPER.contactTolerance ? 'above'
    : gap < -A4_PAPER.contactTolerance ? 'below' : 'contact'
  return { status, gap }
}

export const PaperSurface = memo(function PaperSurface() {
  const thickness = 0.04
  return <mesh position={[A4_PAPER.centerX, A4_PAPER.z - thickness / 2, -A4_PAPER.centerY]} receiveShadow>
    <boxGeometry args={[A4_PAPER.depth, thickness, A4_PAPER.width]} />
    <meshStandardMaterial color="#dcdcca" roughness={0.94}
      polygonOffset polygonOffsetFactor={-2} polygonOffsetUnits={-4} />
  </mesh>
})

const STATUS_LABELS = {
  outside: 'Outside sheet',
  above: 'Above paper',
  contact: 'Touching paper',
  below: 'Below paper',
} as const

export function PaperContactReadout({ tcp, estimated }: { tcp: Vec3; estimated: boolean }) {
  const { status, gap } = paperContact(tcp)
  return <div className="paper-readout">
    <span className="paper-size">
      <File size={13} /> A4 <span>{A4_PAPER.width} × {A4_PAPER.depth} cm</span>
    </span>
    <span className="paper-contact" data-testid="paper-contact" data-status={status}
      title={estimated ? 'Contact estimated from the commanded pose' : 'Model contact within 1 mm of the sheet'}>
      <i aria-hidden />
      <span role="status">{STATUS_LABELS[status]}</span>
      {(status === 'above' || status === 'below') && <small>{(Math.abs(gap) * 10).toFixed(1)} mm</small>}
    </span>
  </div>
}
