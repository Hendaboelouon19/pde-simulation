import { useEffect, useMemo } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { bracketSnapshots, type PdeRun } from './pdeLoader';
import { PDE_DISPLAY_MAX_UG_PER_ML, PDE_DISPLAY_MIN_UG_PER_ML } from './provider';

const vertexShader = `
	in vec3 position;
	out vec3 vLocalPosition;
	void main() {
		vLocalPosition = position;
		gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
	}
`;

const concentrationFunctions = `
	uniform sampler2D uFrame0;
	uniform sampler2D uFrame1;
	uniform sampler2D uInsideMask;
	uniform vec2 uGridMin;
	uniform vec2 uGridStep;
	uniform vec2 uGridSize;
	uniform float uFrameMix;

	float sampleFrame0(ivec2 lo, ivec2 hi, vec2 f) {
		float c00 = texelFetch(uFrame0, ivec2(lo.x, lo.y), 0).r;
		float c10 = texelFetch(uFrame0, ivec2(hi.x, lo.y), 0).r;
		float c01 = texelFetch(uFrame0, ivec2(lo.x, hi.y), 0).r;
		float c11 = texelFetch(uFrame0, ivec2(hi.x, hi.y), 0).r;
		return mix(mix(c00, c10, f.x), mix(c01, c11, f.x), f.y);
	}

	float sampleFrame1(ivec2 lo, ivec2 hi, vec2 f) {
		float c00 = texelFetch(uFrame1, ivec2(lo.x, lo.y), 0).r;
		float c10 = texelFetch(uFrame1, ivec2(hi.x, lo.y), 0).r;
		float c01 = texelFetch(uFrame1, ivec2(lo.x, hi.y), 0).r;
		float c11 = texelFetch(uFrame1, ivec2(hi.x, hi.y), 0).r;
		return mix(mix(c00, c10, f.x), mix(c01, c11, f.x), f.y);
	}

	float samplePdeConcentration(vec2 radialAxialMm) {
		vec2 gridPosition = (radialAxialMm - uGridMin) / uGridStep;
		ivec2 gridSize = ivec2(uGridSize);
		if (any(lessThan(gridPosition, vec2(0.0))) ||
			any(greaterThan(gridPosition, vec2(gridSize - ivec2(1))))) return 0.0;

		ivec2 lo = ivec2(floor(gridPosition));
		ivec2 hi = min(lo + ivec2(1), gridSize - ivec2(1));
		vec2 fraction = gridPosition - vec2(lo);
		ivec2 maskIndex = ivec2(floor(gridPosition + vec2(0.5)));
		if (texelFetch(uInsideMask, maskIndex, 0).r < 0.5) return 0.0;

		float lowerFrame = sampleFrame0(lo, hi, fraction);
		float upperFrame = sampleFrame1(lo, hi, fraction);
		float concentration = mix(lowerFrame, upperFrame, uFrameMix);
		return max(concentration, 0.0);
	}

	float fixedLogLevel(float concentration) {
		if (concentration <= 0.0) return 0.0;
		float bounded = clamp(concentration, ${PDE_DISPLAY_MIN_UG_PER_ML.toExponential()}, ${PDE_DISPLAY_MAX_UG_PER_ML.toFixed(1)});
		return log(bounded / ${PDE_DISPLAY_MIN_UG_PER_ML.toExponential()}) /
			log(${(PDE_DISPLAY_MAX_UG_PER_ML / PDE_DISPLAY_MIN_UG_PER_ML).toExponential()});
	}

	vec3 concentrationColor(float level) {
		vec3 purple = vec3(0.16, 0.04, 0.30);
		vec3 blue = vec3(0.10, 0.30, 0.78);
		vec3 cyan = vec3(0.05, 0.78, 0.78);
		vec3 yellow = vec3(0.98, 0.88, 0.18);
		if (level < 0.33) return mix(purple, blue, level / 0.33);
		if (level < 0.72) return mix(blue, cyan, (level - 0.33) / 0.39);
		return mix(cyan, yellow, (level - 0.72) / 0.28);
	}
`;

const cloudFragmentShader = `
	precision highp float;
	precision highp sampler2D;
	in vec3 vLocalPosition;
	out vec4 outColor;

	${concentrationFunctions}
	uniform float uOpacity;
	uniform vec3 uScale;
	uniform bool uHalfEye;

	void main() {
		vec3 rayOrigin = cameraPosition / uScale;
		vec3 rayDirection = normalize(vLocalPosition - rayOrigin);
		vec3 safeDirection = vec3(
			abs(rayDirection.x) < 0.000001 ? 0.000001 : rayDirection.x,
			abs(rayDirection.y) < 0.000001 ? 0.000001 : rayDirection.y,
			abs(rayDirection.z) < 0.000001 ? 0.000001 : rayDirection.z
		);
		vec3 inverseDirection = 1.0 / safeDirection;
		vec3 first = (-1.0 - rayOrigin) * inverseDirection;
		vec3 second = (1.0 - rayOrigin) * inverseDirection;
		vec3 nearPoint = min(first, second);
		vec3 farPoint = max(first, second);
		float enterDistance = max(max(nearPoint.x, nearPoint.y), max(nearPoint.z, 0.0));
		float exitDistance = min(farPoint.x, min(farPoint.y, farPoint.z));
		if (exitDistance <= enterDistance) discard;

		vec4 accumulated = vec4(0.0);
		float stepLength = (exitDistance - enterDistance) / 144.0;
		for (int step = 0; step < 144; step++) {
			float distanceAlongRay = enterDistance + (float(step) + 0.5) * stepLength;
			vec3 localPosition = rayOrigin + rayDirection * distanceAlongRay;
			vec3 modelPosition = localPosition * uScale;
			if (uHalfEye && modelPosition.z > 0.0) continue;

			float radiusMm = length(modelPosition.xz) * 1000.0;
			float axialMm = modelPosition.y * 1000.0;
			float concentration = samplePdeConcentration(vec2(radiusMm, axialMm));
			if (concentration <= 0.0) continue;

			float logLevel = clamp(fixedLogLevel(concentration), 0.0, 1.0);
			float extinction = 0.004 + 0.09 * logLevel;
			float sampleAlpha = 1.0 - exp(-extinction * uOpacity * stepLength * 60.0);
			float remaining = 1.0 - accumulated.a;
			accumulated.rgb += concentrationColor(logLevel) * sampleAlpha * remaining;
			accumulated.a += sampleAlpha * remaining;
			if (accumulated.a > 0.98) break;
		}

		if (accumulated.a < 0.001) discard;
		outColor = vec4(accumulated.rgb / accumulated.a, accumulated.a);
	}
`;

const sliceVertexShader = `
	in vec3 position;
	out vec3 vModelPosition;
	uniform float uSliceZ;
	void main() {
		vModelPosition = vec3(position.x, uSliceZ, position.y);
		gl_Position = projectionMatrix * modelViewMatrix * vec4(position.x, 0.0, position.y, 1.0);
	}
`;

const sliceFragmentShader = `
	precision highp float;
	precision highp sampler2D;
	in vec3 vModelPosition;
	out vec4 outColor;
	${concentrationFunctions}
	uniform bool uContours;
	uniform bool uHalfEye;
	uniform float uSliceOpacity;

	void main() {
		if (uHalfEye && vModelPosition.z > 0.0) discard;
		float radiusMm = length(vModelPosition.xz) * 1000.0;
		float axialMm = vModelPosition.y * 1000.0;
		float concentration = samplePdeConcentration(vec2(radiusMm, axialMm));
		if (concentration <= 0.0) discard;

		float level = clamp(fixedLogLevel(concentration), 0.0, 1.0);
		vec3 color = concentrationColor(level);
		if (uContours) {
			float phase = fract(level * 8.0);
			float distanceToContour = min(phase, 1.0 - phase);
			if (distanceToContour < max(fwidth(level) * 0.8, 0.008)) {
				color = mix(color, vec3(0.05, 0.03, 0.12), 0.72);
			}
		}
		outColor = vec4(color, uSliceOpacity);
	}
`;

function makeFloatFrameTexture(run: PdeRun, frameIndex: number): THREE.DataTexture {
	const frameSize = run.radialCount * run.axialCount;
	const frame = run.concentrationFrames.subarray(frameIndex * frameSize, (frameIndex + 1) * frameSize);
	const texture = new THREE.DataTexture(frame, run.radialCount, run.axialCount, THREE.RedFormat, THREE.FloatType);
	texture.internalFormat = 'R32F';
	texture.minFilter = THREE.NearestFilter;
	texture.magFilter = THREE.NearestFilter;
	texture.unpackAlignment = 1;
	texture.needsUpdate = true;
	return texture;
}

function makeMaskTexture(run: PdeRun): THREE.DataTexture {
	const texture = new THREE.DataTexture(run.insideMask, run.radialCount, run.axialCount, THREE.RedFormat, THREE.UnsignedByteType);
	texture.internalFormat = 'R8';
	texture.minFilter = THREE.NearestFilter;
	texture.magFilter = THREE.NearestFilter;
	texture.unpackAlignment = 1;
	texture.needsUpdate = true;
	return texture;
}

function frameUniforms(run: PdeRun, fraction: number, lowerFrame: THREE.DataTexture, upperFrame: THREE.DataTexture, mask: THREE.DataTexture) {
	const r = run.manifest.display_grid.r_mm;
	const z = run.manifest.display_grid.z_mm;
	return {
		uFrame0: { value: lowerFrame },
		uFrame1: { value: upperFrame },
		uInsideMask: { value: mask },
		uGridMin: { value: new THREE.Vector2(r[0], z[0]) },
		uGridStep: { value: new THREE.Vector2(r[1] - r[0], z[1] - z[0]) },
		uGridSize: { value: new THREE.Vector2(run.radialCount, run.axialCount) },
		uFrameMix: { value: fraction },
	};
}

export function Volume({
	run,
	time,
	visible,
	opacity,
	halfEye,
}: {
	run: PdeRun;
	time: number;
	visible: boolean;
	opacity: number;
	halfEye: boolean;
}) {
	const bracket = useMemo(
		() => bracketSnapshots(run.manifest.snapshot_times_days, time),
		[run, time],
	);
	const lowerTexture = useMemo(() => makeFloatFrameTexture(run, bracket.lower), [run, bracket.lower]);
	const upperTexture = useMemo(() => bracket.upper === bracket.lower
		? lowerTexture
		: makeFloatFrameTexture(run, bracket.upper), [run, bracket.upper, bracket.lower, lowerTexture]);
	const maskTexture = useMemo(() => makeMaskTexture(run), [run]);
	const scale = [run.manifest.geometry.b_mm * 0.001, run.manifest.geometry.a_mm * 0.001, run.manifest.geometry.b_mm * 0.001] as const;
	const material = useMemo(() => new THREE.ShaderMaterial({
		glslVersion: THREE.GLSL3,
		transparent: true,
		depthWrite: false,
		depthTest: false,
		side: THREE.BackSide,
		toneMapped: false,
		uniforms: {
			...frameUniforms(run, bracket.fraction, lowerTexture, upperTexture, maskTexture),
			uOpacity: { value: opacity },
			uScale: { value: new THREE.Vector3(...scale) },
			uHalfEye: { value: halfEye },
		},
		vertexShader,
		fragmentShader: cloudFragmentShader,
	}), [run, lowerTexture, upperTexture, maskTexture, scale[0], scale[1], scale[2]]);

	useEffect(() => {
		lowerTexture.needsUpdate = true;
		if (upperTexture !== lowerTexture) upperTexture.needsUpdate = true;
		maskTexture.needsUpdate = true;
		material.needsUpdate = true;
		return () => {
			lowerTexture.dispose();
			if (upperTexture !== lowerTexture) upperTexture.dispose();
			maskTexture.dispose();
			material.dispose();
		};
	}, [lowerTexture, upperTexture, maskTexture, material]);

	useFrame(() => {
		material.uniforms.uFrameMix.value = bracket.fraction;
		material.uniforms.uOpacity.value = opacity;
		material.uniforms.uHalfEye.value = halfEye;
	});

	if (!visible) return null;
	return (
		<mesh scale={scale} material={material} renderOrder={2}>
			<boxGeometry args={[2, 2, 2]} />
		</mesh>
	);
}

export function ConcentrationSlice({
	run,
	time,
	positionMm,
	halfEye,
	contours,
}: {
	run: PdeRun;
	time: number;
	positionMm: number;
	halfEye: boolean;
	contours: boolean;
}) {
	const bracket = useMemo(
		() => bracketSnapshots(run.manifest.snapshot_times_days, time),
		[run, time],
	);
	const lowerTexture = useMemo(() => makeFloatFrameTexture(run, bracket.lower), [run, bracket.lower]);
	const upperTexture = useMemo(() => bracket.upper === bracket.lower
		? lowerTexture
		: makeFloatFrameTexture(run, bracket.upper), [run, bracket.upper, bracket.lower, lowerTexture]);
	const maskTexture = useMemo(() => makeMaskTexture(run), [run]);
	const a = run.manifest.geometry.a_mm;
	const b = run.manifest.geometry.b_mm;
	const material = useMemo(() => new THREE.ShaderMaterial({
		glslVersion: THREE.GLSL3,
		transparent: true,
		depthWrite: false,
		depthTest: false,
		side: THREE.DoubleSide,
		toneMapped: false,
		uniforms: {
			...frameUniforms(run, bracket.fraction, lowerTexture, upperTexture, maskTexture),
			uSliceZ: { value: positionMm * 0.001 },
			uContours: { value: contours },
			uHalfEye: { value: halfEye },
			uSliceOpacity: { value: 0.96 },
		},
		vertexShader: sliceVertexShader,
		fragmentShader: sliceFragmentShader,
	}), [run, lowerTexture, upperTexture, maskTexture, a, b]);

	useEffect(() => {
		lowerTexture.needsUpdate = true;
		if (upperTexture !== lowerTexture) upperTexture.needsUpdate = true;
		maskTexture.needsUpdate = true;
		material.needsUpdate = true;
		return () => {
			lowerTexture.dispose();
			if (upperTexture !== lowerTexture) upperTexture.dispose();
			maskTexture.dispose();
			material.dispose();
		};
	}, [lowerTexture, upperTexture, maskTexture, material]);

	useFrame(() => {
		material.uniforms.uFrameMix.value = bracket.fraction;
		material.uniforms.uSliceZ.value = positionMm * 0.001;
		material.uniforms.uContours.value = contours;
		material.uniforms.uHalfEye.value = halfEye;
	});

	return (
		<mesh material={material} renderOrder={1}>
			<planeGeometry args={[b * 0.002, b * 0.002]} />
		</mesh>
	);
}