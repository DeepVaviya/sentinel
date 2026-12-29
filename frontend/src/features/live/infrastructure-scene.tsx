import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { QuadraticBezierCurve3, Quaternion, Vector3 } from 'three';
import { gsap } from 'gsap';
import { useReducedMotion } from 'motion/react';
import { Maximize, Minus, Plus, RotateCcw, RotateCw } from 'lucide-react';
import { colors, type MapNode, type Topology } from './infrastructure';

type SceneProps = {
  graph: Topology;
  selected: string;
  choose: (name: string) => void;
  onFailure: () => void;
};
type View = { angle: number; zoom: number; pitch: number };
const initial: View = { angle: 0.56, zoom: 1, pitch: 0.88 };
const clamp = (x: number, min: number, max: number) => Math.min(max, Math.max(min, x));

function Station({ node, active, choose }: { node: MapNode; active: boolean; choose: SceneProps['choose'] }) {
  const color = colors[node.tone];
  const storage = node.name === 'MongoDB' || node.name === 'Redis';
  return (
    <group
      position={[node.x, 0, node.z]}
      onClick={(e) => {
        e.stopPropagation();
        if (e.delta < 5) choose(node.name);
      }}
    >
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
        <ringGeometry args={[active ? 0.97 : 0.78, active ? 1.05 : 0.81, 48]} />
        <meshBasicMaterial color={active ? 'white' : color} transparent opacity={active ? 1 : 0.5} />
      </mesh>
      <mesh position={[0, 0.1, 0]}>
        <cylinderGeometry args={[0.74, 0.81, 0.16, 8]} />
        <meshStandardMaterial color="#273b53" />
      </mesh>
      {[0, 1, 2].map((k) => (
        <group position={[0, 0.32 + k * 0.29, 0]} key={k}>
          <mesh>
            {storage ? (
              <cylinderGeometry args={[0.56, 0.56, 0.23, 32]} />
            ) : (
              <boxGeometry args={[1.12, 0.23, 0.86]} />
            )}
            <meshStandardMaterial color={active ? '#6597ba' : '#385373'} metalness={0.2} roughness={0.55} />
          </mesh>
          <mesh position={[0, 0.115, 0]}>
            {storage ? (
              <cylinderGeometry args={[0.54, 0.54, 0.035, 32]} />
            ) : (
              <boxGeometry args={[1.1, 0.035, 0.84]} />
            )}
            <meshBasicMaterial color={color} transparent opacity={k === 2 ? 0.92 : 0.65} />
          </mesh>
          {!storage && (
            <mesh position={[-0.34, 0, 0.44]}>
              <boxGeometry args={[0.19, 0.06, 0.025]} />
              <meshBasicMaterial color={color} />
            </mesh>
          )}
        </group>
      ))}
      {node.alerts.length > 0 && (
        <mesh position={[0, 1.44, 0]}>
          <octahedronGeometry args={[0.21]} />
          <meshBasicMaterial color={color} />
        </mesh>
      )}
    </group>
  );
}

function Route({
  from,
  to,
  failed,
  focus,
  dim,
}: {
  from: MapNode;
  to: MapNode;
  failed: boolean;
  focus: boolean;
  dim: boolean;
}) {
  const { curve, arrow, rotation } = useMemo(() => {
    const a = new Vector3(from.x, 0.54, from.z),
      b = new Vector3(to.x, 0.54, to.z);
    const mid = a.clone().lerp(b, 0.5);
    mid.y += a.distanceTo(b) * 0.39;
    mid.x += (b.z - a.z) * 0.11;
    mid.z -= (b.x - a.x) * 0.11;
    const curve = new QuadraticBezierCurve3(a, mid, b);
    return {
      curve,
      arrow: curve.getPoint(0.68),
      rotation: new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), curve.getTangent(0.68)),
    };
  }, [from.x, from.z, to.x, to.z]);
  const color = failed ? colors.critical : focus ? '#8fe5ff' : '#729ced';
  return (
    <group>
      <mesh>
        <tubeGeometry args={[curve, 24, focus ? 0.039 : 0.024, 5, false]} />
        <meshBasicMaterial color={color} transparent opacity={dim ? 0.13 : 0.9} />
      </mesh>
      <mesh quaternion={rotation} position={arrow}>
        <coneGeometry args={[0.125, 0.32, 8]} />
        <meshBasicMaterial color={failed ? color : '#c7e8ff'} transparent opacity={dim ? 0.13 : 1} />
      </mesh>
    </group>
  );
}

function World({
  graph,
  selected,
  choose,
  view,
  dragging,
  labels,
  onFailure,
}: SceneProps & { view: View; dragging: boolean; labels: Map<string, HTMLButtonElement> }) {
  const gl = useThree((s) => s.gl);
  const invalidate = useThree((s) => s.invalidate);
  const reduced = useReducedMotion();
  const cameraView = useRef({ ...initial });
  const point = useMemo(() => new Vector3(), []);
  const byName = new Map(graph.nodes.map((n) => [n.name, n]));
  useEffect(() => {
    const canvas = gl.domElement;
    canvas.addEventListener('webglcontextlost', onFailure);
    return () => canvas.removeEventListener('webglcontextlost', onFailure);
  }, [gl, onFailure]);
  useEffect(() => {
    const now = cameraView.current;
    if (reduced || dragging) {
      Object.assign(now, view);
      invalidate();
      return;
    }
    const tween = gsap.to(now, { ...view, duration: 0.36, ease: 'power2.out', onUpdate: () => invalidate() });
    return () => {
      tween.kill();
    };
  }, [view, reduced, dragging, invalidate]);
  useFrame(({ camera, size }) => {
    const { zoom, angle, pitch } = cameraView.current;
    const radius = 20 * Math.cos(pitch);
    camera.position.set(Math.sin(angle) * radius, 20 * Math.sin(pitch), Math.cos(angle) * radius);
    camera.lookAt(0, 0.44, 0);
    const extent = Math.max(...graph.nodes.map((n) => Math.hypot(n.x, n.z)), 2);
    camera.zoom =
      zoom *
      Math.min(
        (size.width - 42) / (2 * extent + 2.4),
        (size.height - 44) / (2 * extent * Math.sin(pitch) + 2.6),
      );
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    for (const n of graph.nodes) {
      const el = labels.get(n.name);
      if (!el) continue;
      point.set(n.x, 0, n.z).project(camera);
      const x = ((1 + point.x) * size.width) / 2,
        y = ((1 - point.y) * size.height) / 2 + camera.zoom * 0.32;
      el.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) translateX(-50%)';
    }
  });
  return (
    <>
      <ambientLight intensity={1.35} />
      <directionalLight position={[5, 9, 4]} intensity={2.5} />
      <directionalLight position={[-6, 5, -4]} intensity={1.85} color="#87c7ff" />
      <gridHelper args={[40, 40, '#263b50', '#1b2b40']} position={[0, -0.04, 0]} />
      {graph.edges.map((e) => {
        const focus = selected === e.from || selected === e.to;
        return (
          <Route
            key={JSON.stringify([e.from, e.to])}
            from={byName.get(e.from)!}
            to={byName.get(e.to)!}
            failed={e.errors > 0}
            focus={focus}
            dim={!!selected && !focus}
          />
        );
      })}
      {graph.nodes.map((n) => (
        <Station key={n.name} node={n} active={n.name === selected} choose={choose} />
      ))}
    </>
  );
}

export default function InfrastructureScene(props: SceneProps) {
  const wrapper = useRef<HTMLDivElement>(null);
  const { onFailure } = props;
  useEffect(() => {
    const element = wrapper.current;
    element?.addEventListener('webglcontextcreationerror', onFailure, true);
    return () => element?.removeEventListener('webglcontextcreationerror', onFailure, true);
  }, [onFailure]);
  const [view, setView] = useState(initial);
  const [dragging, drag] = useState(false);
  const start = useRef<{ x: number; y: number; view: View; id: number } | null>(null);
  const labels = useMemo(() => new Map<string, HTMLButtonElement>(), []);
  const shift = (angle: number, zoom = 0) =>
    setView((v) => ({ ...v, angle: v.angle + angle, zoom: clamp(v.zoom + zoom, 0.65, 1.8) }));
  function move(e: ReactPointerEvent) {
    const s = start.current;
    if (!s || s.id !== e.pointerId) return;
    setView({
      ...s.view,
      angle: s.view.angle - (e.clientX - s.x) * 0.008,
      pitch: clamp(s.view.pitch + (e.clientY - s.y) * 0.006, 0.45, 1.32),
    });
  }
  return (
    <>
      <div className="infra-canvas">
        <div
          ref={wrapper}
          className="infra-drag"
          aria-hidden="true"
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            start.current = { x: e.clientX, y: e.clientY, id: e.pointerId, view };
            // Keep the click target on the canvas so Fiber can hit-test the model.
            if (e.target instanceof Element) e.target.setPointerCapture(e.pointerId);
            drag(true);
          }}
          onPointerMove={move}
          onLostPointerCapture={() => {
            start.current = null;
            drag(false);
          }}
        >
          <Canvas
            orthographic
            frameloop="demand"
            dpr={[1, 1.5]}
            gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }}
            camera={{ near: 0.1, far: 90, position: [5, 15, 14] }}
          >
            <World {...props} view={view} labels={labels} dragging={dragging} />
          </Canvas>
        </div>
        {props.graph.nodes.map((n) => (
          <button
            className="infra-label"
            key={n.name}
            ref={(el) => {
              if (el) labels.set(n.name, el);
              else labels.delete(n.name);
            }}
            title={n.name + ' · ' + n.status}
            aria-label={n.name + ', ' + n.status + ', ' + n.alerts.length + ' open incidents'}
            aria-pressed={props.selected === n.name}
            onClick={() => props.choose(n.name)}
          >
            <i style={{ background: colors[n.tone] }} />
            <span>{n.label}</span>
            {!!n.alerts.length && <strong style={{ color: colors[n.tone] }}>! {n.alerts.length}</strong>}
          </button>
        ))}
      </div>
      <div className="infra-tools">
        <span className="text-muted">
          Drag to orbit · Arrows show call direction · Red routes include failures
        </span>
        <div className="flex gap-1">
          <button aria-label="Rotate left" onClick={() => shift(-Math.PI / 6)}>
            <RotateCcw size={15} />
          </button>
          <button aria-label="Rotate right" onClick={() => shift(Math.PI / 6)}>
            <RotateCw size={15} />
          </button>
          <button aria-label="Zoom out" disabled={view.zoom <= 0.65} onClick={() => shift(0, -0.15)}>
            <Minus size={15} />
          </button>
          <button aria-label="Zoom in" disabled={view.zoom >= 1.8} onClick={() => shift(0, 0.15)}>
            <Plus size={15} />
          </button>
          <button aria-label="Fit all nodes" onClick={() => setView(initial)}>
            <Maximize size={15} />
          </button>
        </div>
      </div>
    </>
  );
}
