import { Canvas, useThree } from '@react-three/fiber';
import { Environment, Html, OrbitControls, PerspectiveCamera, useGLTF } from '@react-three/drei';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { PdeRun } from './pdeLoader';
import { ConcentrationSlice, Volume } from './Volume';

export type ViewMode = 'slice' | 'cloud' | 'both';
export type AnatomyState = Record<string, { visible: boolean; opacity: number }>;

function normalizedName(value: string): string {
	return value.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function Model({
	mode,
	anatomy,
	anatomyOpacity,
}: {
	mode: 'half' | 'full';
	anatomy: AnatomyState;
	anatomyOpacity: number;
}) {
	const url = mode === 'half' ? '/models/half-eye.glb' : '/models/full-eye.glb';
	const { scene } = useGLTF(url);
	const clone = useMemo(() => {
		const model = scene.clone(true);
		model.traverse((object) => {
			if (!(object instanceof THREE.Mesh)) return;
			object.material = Array.isArray(object.material)
				? object.material.map((material) => material.clone())
				: object.material.clone();
		});
		return model;
	}, [scene]);

	useEffect(() => {
		clone.traverse((object) => {
			const name = normalizedName(object.name);
			if (
				name === 'simulation' ||
				name === 'injectionmarker' ||
				name === 'vitreousdomain' ||
				name === 'macularmeasurementproxy' ||
				name === 'anteriorexitoverlay' ||
				name === 'drugfieldruntime'
			) object.visible = false;

			if (!(object instanceof THREE.Mesh)) return;
			if (mode === 'full' && name.includes('cutawaywedge')) object.scale.set(1, 1, 1);

			const anatomyKey = Object.keys(anatomy).find((key) => name.includes(normalizedName(key)));
			const state = anatomyKey ? anatomy[anatomyKey] : undefined;
			if (state) object.visible = state.visible;

			const baseOpacity = name.includes('sclera') ? 0.58 : 0.9;
			const materialOpacity = anatomyOpacity * (state?.opacity ?? 1) * baseOpacity;
			const materials = Array.isArray(object.material) ? object.material : [object.material];
			materials.forEach((material) => {
				material.transparent = materialOpacity < 0.995;
				material.opacity = materialOpacity;
				material.depthWrite = materialOpacity >= 0.995;
				material.needsUpdate = true;
			});
		});
	}, [clone, mode, anatomy, anatomyOpacity]);

	useEffect(() => () => {
		clone.traverse((object) => {
			if (!(object instanceof THREE.Mesh)) return;
			const materials = Array.isArray(object.material) ? object.material : [object.material];
			materials.forEach((material) => material.dispose());
		});
	}, [clone]);

	return <primitive object={clone} />;
}

function InjectionRing({ run, visible }: { run: PdeRun; visible: boolean }) {
	if (!visible) return null;
	const { rho, q } = run.manifest.inputs;
	const radius = rho * run.manifest.geometry.b_mm * 0.001;
	const axial = q * run.manifest.geometry.a_mm * 0.001;
	return (
		<mesh position={[0, axial, 0]} rotation={[Math.PI / 2, 0, 0]} renderOrder={4}>
			<torusGeometry args={[radius, 0.00022, 8, 96]} />
			<meshBasicMaterial color="#f04d78" transparent opacity={0.85} depthTest={false} toneMapped={false} />
		</mesh>
	);
}

function TargetProxy({ run, visible }: { run: PdeRun; visible: boolean }) {
	if (!visible) return null;
	const radius = run.manifest.fixed_parameters.r_mac * 0.001;
	const posteriorY = -run.manifest.geometry.a_mm * 0.001;
	return (
		<mesh position={[0, posteriorY, 0]} rotation={[Math.PI / 2, 0, 0]} renderOrder={4}>
			<circleGeometry args={[radius, 48]} />
			<meshBasicMaterial color="#087e8b" transparent opacity={0.62} side={THREE.DoubleSide} depthTest={false} toneMapped={false} />
		</mesh>
	);
}

function AnatomyLabels({ anatomy }: { anatomy: AnatomyState }) {
	const labels = [
		{ key: 'Lens', text: 'Lens', position: [0, 0.0085, -0.0048] as [number, number, number] },
		{ key: 'Retina', text: 'Retina', position: [0.0085, -0.004, -0.008] as [number, number, number] },
		{ key: 'Macula', text: 'Anatomical macula', position: [-0.0018, -0.0084, -0.0018] as [number, number, number] },
	];
	return labels.map(({ key, text, position }) => anatomy[key]?.visible && (
		<Html key={key} position={position} className="scene-label" center distanceFactor={0.04}>
			{text}
		</Html>
	));
}

function CameraFit({ mode, resetViewKey }: { mode: 'half' | 'full'; resetViewKey: number }) {
	const { camera } = useThree();
	useEffect(() => {
		camera.up.set(1, 0, 0);
		camera.position.set(0, 0, mode === 'half' ? 0.043 : 0.048);
		camera.lookAt(0, 0, 0);
		camera.updateProjectionMatrix();
	}, [camera, mode, resetViewKey]);
	return null;
}

export default function Viewer({
	mode,
	run,
	time,
	anatomy,
	viewMode,
	slicePositionMm,
	cloudOpacity,
	anatomyOpacity,
	contours,
	showDomain,
	resetViewKey,
}: {
	mode: 'half' | 'full';
	run: PdeRun;
	time: number;
	anatomy: AnatomyState;
	viewMode: ViewMode;
	slicePositionMm: number;
	cloudOpacity: number;
	anatomyOpacity: number;
	contours: boolean;
	showDomain: boolean;
	resetViewKey: number;
}) {
	const controls = useRef<any>(null);
	const showSlice = viewMode !== 'cloud' && anatomy.Vitreous.visible;
	const showCloud = viewMode !== 'slice' && anatomy.Vitreous.visible;
	const a = run.manifest.geometry.a_mm * 0.001;
	const b = run.manifest.geometry.b_mm * 0.001;

	useEffect(() => {
		const orbit = controls.current;
		if (!orbit) return;
		orbit.target.set(0, 0, 0);
		orbit.object.up.set(1, 0, 0);
		orbit.object.position.set(0, 0, mode === 'half' ? 0.043 : 0.048);
		orbit.object.lookAt(0, 0, 0);
		orbit.update();
		orbit.saveState();
	}, [mode, resetViewKey]);

	return (
		<Canvas style={{ width: '100%', height: '100%' }} gl={{ antialias: true, alpha: true }} dpr={[1, 1.5]} onCreated={({ gl }) => gl.setClearColor('#edf3f2', 1)}>
			<PerspectiveCamera makeDefault position={[0, 0, 0.043]} up={[1, 0, 0]} fov={34} near={0.001} far={1} />
			<CameraFit mode={mode} resetViewKey={resetViewKey} />
			<ambientLight intensity={1.5} />
			<hemisphereLight args={['#ffffff', '#9eb6af', 0.9]} />
			<directionalLight position={[0.035, 0.045, 0.065]} intensity={2.4} />
			<directionalLight position={[-0.055, -0.02, -0.045]} intensity={0.75} />
			<Suspense fallback={<Html center><div className="loading">Loading eye model…</div></Html>}>
				<Model mode={mode} anatomy={anatomy} anatomyOpacity={anatomyOpacity} />
			</Suspense>
			{showSlice && <ConcentrationSlice run={run} time={time} positionMm={slicePositionMm} halfEye={mode === 'half'} contours={contours} />}
			{showCloud && <Volume run={run} time={time} visible opacity={cloudOpacity} halfEye={mode === 'half'} />}
			<InjectionRing run={run} visible={anatomy['Injection location'].visible} />
			<TargetProxy run={run} visible={anatomy['On-axis target proxy'].visible} />
			<AnatomyLabels anatomy={anatomy} />
			{showDomain && (
				<mesh scale={[b, a, b]}>
					<sphereGeometry args={[1, 48, 32]} />
					<meshBasicMaterial color="#668d8b" wireframe transparent opacity={0.22} depthWrite={false} />
				</mesh>
			)}
			<OrbitControls ref={controls} makeDefault enablePan enableDamping minDistance={0.025} maxDistance={0.16} target={[0, 0, 0]} />
			<Environment preset="studio" />
		</Canvas>
	);
}