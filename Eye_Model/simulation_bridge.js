// Helpers for an existing Three.js application. Requires Three.js and GLTFLoader.
// This file does not solve the PDE or predict drug concentrations.
export function bindEye(gltf) {
  const root = gltf.scene;
  const get = name => {
    const obj = root.getObjectByName(name);
    if (!obj) throw new Error(`Eye object missing: ${name}`);
    return obj;
  };
  return {
    root, get,
    setPartVisible(name, visible) { get(name).visible = Boolean(visible); },
    setCutaway(enabled) {
      root.traverse(obj => {
        if (obj.name.endsWith('_CutawayWedge')) obj.scale.setScalar(enabled ? 0 : 1);
      });
    },
    showOverlay(name, enabled) {
      if (!['MacularMeasurementProxy', 'AnteriorExitOverlay'].includes(name)) {
        throw new Error('Not a simulation overlay');
      }
      get(name).scale.setScalar(enabled ? 1 : 0);
    },
    setInjection(rho, q, phi = 0, aMm = 8.89, bMm = 11.275) {
      if (rho < 0 || rho * rho + q * q >= 1) throw new Error('Injection outside spheroid');
      const obj = get('InjectionMarker');
      obj.position.set(.001*bMm*rho*Math.cos(phi), .001*aMm*q, -.001*bMm*rho*Math.sin(phi));
      // Existing exported marker geometry has its origin at its baseline position.
      // GLB keeps this object translation; coordinates above replace it.
      return obj;
    },
    setVitreousProxyDimensions(aMm, bMm) {
      if (!(aMm > 0 && bMm > 0)) throw new Error('Axes must be positive');
      get('VitreousDomain').scale.set(bMm/11.275, aMm/8.89, bMm/11.275);
      // This updates ONLY the domain display. Regenerate PDE mesh/results,
      // and update attached anatomical geometry consistently before claiming a new simulation.
    }
  };
}
export function cylindricalMmToGlb(rMm, zMm, phi = 0) {
  return [.001*rMm*Math.cos(phi), .001*zMm, -.001*rMm*Math.sin(phi)];
}
export function sampleAxisymmetricAtGlbPoint(xM, yM, zM, timeDays, samplePde) {
  const rMm = 1000*Math.hypot(xM, zM);
  const zMm = 1000*yM;
  return samplePde(rMm, zMm, timeDays); // Actual solver/interpolator supplied by you.
}
