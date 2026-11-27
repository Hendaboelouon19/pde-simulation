"""Existing notebook FEM solver, extracted without model changes.
Importing this module does not run simulations, sweeps, plotting or dataset generation.
Only export-related addition: when snapshots are requested, save the final field too.
"""
import time
import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla
from scipy.spatial import Delaunay, cKDTree
from scipy.special import ive
from scipy.integrate import quad

FIXED = dict(
    b=11.275,      # mm, equatorial semi-axis
    R_L=4.695,     # mm, lens half-diameter (reflecting lens proxy)
    alpha=0.80,    # anterior exit cutoff, z >= alpha*a
    M0=500.0,      # ug, ONE fixed injected mass
    sigma=0.50,    # mm, Gaussian bolus width
    r_mac=1.5,     # mm, macular patch radius
    C_ref=0.12,    # ug/mL, reference concentration
)

BASELINE = dict(a=8.89, D=9.2448, P_ant=16.5024, P_post=0.156384, rho=0.25, q=0.0)

RANGES = {
    "a":      dict(lo=8.16,     hi=10.70,    scale="uniform"),
    "D":      dict(lo=4.6224,   hi=13.8672,  scale="log"),
    "P_ant":  dict(lo=10.7136,  hi=33.8688,  scale="log"),
    "P_post": dict(lo=0.108000, hi=0.210816, scale="log"),
    "rho":    dict(lo=0.10,     hi=0.45,     scale="uniform"),
    "q":      dict(lo=-0.40,    hi=0.40,     scale="uniform"),
}

def surface_angles(a, b, R_L, alpha, r_mac):
    """Outer surface is r = b sin(th), z = a cos(th), th = 0 (anterior pole) .. pi (posterior pole).
    Returns the angles where the boundary type changes."""
    th_L = np.arcsin(R_L / b)          # lens proxy edge  (r = R_L, z > 0)
    th_al = np.arccos(alpha)           # anterior cutoff  (z = alpha*a)
    th_m = np.pi - np.arcsin(r_mac / b)  # macular patch edge (r = r_mac, z < 0)
    return th_L, th_al, th_m

def build_mesh(a, h, b=FIXED["b"], R_L=FIXED["R_L"], alpha=FIXED["alpha"], r_mac=FIXED["r_mac"]):
    """Delaunay triangulation of the half-spheroid {r>=0, r^2/b^2+z^2/a^2<1} with target edge size h.
    Boundary nodes are placed exactly at the lens / anterior-exit / posterior-exit / macular-patch transitions."""
    th_L, th_al, th_m = surface_angles(a, b, R_L, alpha, r_mac)
    breaks = [0.0, th_L, th_al, th_m, np.pi]
    fine = np.linspace(0, np.pi, 40001)
    ds = np.sqrt((b * np.cos(fine)) ** 2 + (a * np.sin(fine)) ** 2)
    s = np.concatenate([[0], np.cumsum(0.5 * (ds[1:] + ds[:-1]) * np.diff(fine))])
    s_of = lambda th: np.interp(th, fine, s)
    th_nodes = [0.0]
    for lo, hi in zip(breaks[:-1], breaks[1:]):
        L = s_of(hi) - s_of(lo)
        n = max(1, int(np.ceil(L / h)))
        targets = np.linspace(s_of(lo), s_of(hi), n + 1)[1:]
        th_nodes.extend(np.interp(targets, s, fine).tolist())
    th_nodes = np.array(th_nodes)
    th_nodes[np.isclose(th_nodes, th_L)] = th_L
    arc = np.column_stack([b * np.sin(th_nodes), a * np.cos(th_nodes)])
    arc[0, 0] = 0.0
    arc[-1, 0] = 0.0
    nax = max(2, int(np.ceil(2 * a / h)))
    zax = np.linspace(-a, a, nax + 1)[1:-1]
    axis = np.column_stack([np.zeros_like(zax), zax])
    # dense boundary sample to measure distance for the interior lattice
    thd = np.linspace(0, np.pi, int(np.ceil(s[-1] / (h / 8))) + 1)
    dense = np.vstack([np.column_stack([b * np.sin(thd), a * np.cos(thd)]),
                       np.column_stack([np.zeros(int(2 * a / (h / 8)) + 1), np.linspace(-a, a, int(2 * a / (h / 8)) + 1)])])
    tree = cKDTree(dense)
    dz = h * np.sqrt(3) / 2
    zs = np.arange(-a, a + dz, dz)
    pts = []
    for j, zj in enumerate(zs):
        rs = (np.arange(0, int(b / h) + 2) + 0.5 * (j % 2)) * h
        pts.append(np.column_stack([rs, np.full_like(rs, zj)]))
    pts = np.vstack(pts)
    inside = (pts[:, 0] / b) ** 2 + (pts[:, 1] / a) ** 2 < 1
    pts = pts[inside]
    pts = pts[tree.query(pts)[0] >= 0.75 * h]
    nodes = np.vstack([arc, axis, pts])
    tri = Delaunay(nodes).simplices
    # make all triangles counter-clockwise
    p = nodes[tri]
    cross = (p[:, 1, 0] - p[:, 0, 0]) * (p[:, 2, 1] - p[:, 0, 1]) - (p[:, 2, 0] - p[:, 0, 0]) * (p[:, 1, 1] - p[:, 0, 1])
    flip = cross < 0
    tri[flip] = tri[flip][:, [0, 2, 1]]
    # boundary edges = edges that belong to exactly one triangle
    e = np.vstack([tri[:, [0, 1]], tri[:, [1, 2]], tri[:, [2, 0]]])
    es = np.sort(e, axis=1)
    key = es[:, 0].astype(np.int64) * len(nodes) + es[:, 1]
    uniq, inv, cnt = np.unique(key, return_inverse=True, return_counts=True)
    bkeys = uniq[cnt == 1]
    bedges = np.column_stack([bkeys // len(nodes), bkeys % len(nodes)])
    mid = 0.5 * (nodes[bedges[:, 0]] + nodes[bedges[:, 1]])
    on_axis = (nodes[bedges[:, 0], 0] < 1e-9) & (nodes[bedges[:, 1], 0] < 1e-9)
    th_mid = np.arctan2(mid[:, 0] / b, mid[:, 1] / a)
    kind = np.full(len(bedges), "post", dtype=object)
    kind[th_mid <= th_al] = "ant"
    kind[th_mid <= th_L] = "lens"
    kind[on_axis] = "axis"
    is_mac = (th_mid >= th_m) & (~on_axis)
    return dict(nodes=nodes, tri=tri, bedges=bedges, kind=kind, is_mac=is_mac, a=a, b=b, h=h)

def assemble(mesh, D, P_ant, P_post):
    """Returns B (weighted mass), K (diffusion + Robin) and the boundary functionals used for the outputs."""
    nodes, tri = mesh["nodes"], mesh["tri"]
    N = len(nodes)
    p = nodes[tri]                      # (ne,3,2)
    r, z = p[:, :, 0], p[:, :, 1]
    A = 0.5 * ((r[:, 1] - r[:, 0]) * (z[:, 2] - z[:, 0]) - (r[:, 2] - r[:, 0]) * (z[:, 1] - z[:, 0]))
    # gradients of the barycentric functions: grad(phi_i) = (db_i, dc_i) / (2A)
    bz = np.column_stack([z[:, 1] - z[:, 2], z[:, 2] - z[:, 0], z[:, 0] - z[:, 1]])   # d/dr numerators
    cr = np.column_stack([r[:, 2] - r[:, 1], r[:, 0] - r[:, 2], r[:, 1] - r[:, 0]])   # d/dz numerators
    rbar = r.mean(axis=1)
    # stiffness: D * 2*pi * rbar * A * grad_i . grad_j   (integrand is linear in r -> centroid rule is exact)
    G = (bz[:, :, None] * bz[:, None, :] + cr[:, :, None] * cr[:, None, :]) / (4 * A[:, None, None])
    Ke = D * 2 * np.pi * rbar[:, None, None] * G  # G already includes the area integral (denominator 4*A)
    # weighted mass: exact integral of phi_i phi_j r over a triangle
    Be = np.empty((len(tri), 3, 3))
    for i in range(3):
        for j in range(3):
            k = 3 - i - j if i != j else None
            if i == j:
                o = [m for m in range(3) if m != i]
                Be[:, i, i] = A / 10 * r[:, i] + A / 30 * (r[:, o[0]] + r[:, o[1]])
            else:
                Be[:, i, j] = A / 30 * (r[:, i] + r[:, j]) + A / 60 * r[:, k]
    Be *= 2 * np.pi
    I = np.repeat(tri, 3, axis=1).ravel()
    J = np.tile(tri, (1, 3)).ravel()
    B = sp.csr_matrix((Be.ravel(), (I, J)), shape=(N, N))
    K = sp.csr_matrix((Ke.ravel(), (I, J)), shape=(N, N))
    # Robin boundary terms on the exit edges
    be, kind = mesh["bedges"], mesh["kind"]
    Pe = np.where(kind == "ant", P_ant, np.where(kind == "post", P_post, 0.0))
    n1, n2 = be[:, 0], be[:, 1]
    r1, r2 = nodes[n1, 0], nodes[n2, 0]
    L = np.hypot(*(nodes[n2] - nodes[n1]).T)
    f = 2 * np.pi * L * Pe
    R11 = f * (r1 / 4 + r2 / 12)
    R22 = f * (r1 / 12 + r2 / 4)
    R12 = f * (r1 / 12 + r2 / 12)
    Ri = np.concatenate([n1, n2, n1, n2])
    Rj = np.concatenate([n1, n2, n2, n1])
    Rv = np.concatenate([R11, R22, R12, R12])
    K = K + sp.csr_matrix((Rv, (Ri, Rj)), shape=(N, N))
    # independent boundary functionals (not derived from K):  int P c dA = loss . c
    loss = np.zeros(N)
    np.add.at(loss, n1, f * (2 * r1 + r2) / 6)
    np.add.at(loss, n2, f * (r1 + 2 * r2) / 6)
    # macular patch: int c dA over the patch edges, and the patch area
    m = mesh["is_mac"]
    fm = 2 * np.pi * L[m]
    wmac = np.zeros(N)
    np.add.at(wmac, n1[m], fm * (2 * r1[m] + r2[m]) / 6)
    np.add.at(wmac, n2[m], fm * (r1[m] + 2 * r2[m]) / 6)
    A_mac = float(np.sum(fm * 0.5 * (r1[m] + r2[m])))
    wM = np.asarray(B.sum(axis=1)).ravel()     # M(t) = wM . c
    return dict(B=B.tocsc(), K=K.tocsc(), loss=loss, wmac=wmac, A_mac=A_mac, wM=wM,
                V_mesh=float(wM.sum()), A=A)

def spheroid_geometry(a, b=FIXED["b"], R_L=FIXED["R_L"], alpha=FIXED["alpha"]):
    V = 4 * np.pi * a * b ** 2 / 3
    th_L = np.arcsin(R_L / b)
    th_al = np.arccos(alpha)
    dA = lambda th: 2 * np.pi * b * np.sin(th) * np.sqrt((b * np.cos(th)) ** 2 + (a * np.sin(th)) ** 2)
    A_ant = quad(dA, th_L, th_al)[0]
    A_post = quad(dA, th_al, np.pi)[0]
    return V, A_ant, A_post

def well_mixed(a, P_ant, P_post, M0=FIXED["M0"], C_ref=FIXED["C_ref"]):
    V, A_ant, A_post = spheroid_geometry(a)
    k = (P_ant * A_ant + P_post * A_post) / V
    C0 = 1000 * M0 / V
    T_mix = max(0.0, np.log(C0 / C_ref) / k)
    return dict(V=V, A_ant=A_ant, A_post=A_post, k_mix=k, C_mix0=C0, T_mix=T_mix, t_half_mix=np.log(2) / k)

def bolus(mesh, wM, a, rho, q, sigma=FIXED["sigma"], M0=FIXED["M0"]):
    r0, z0 = mesh["b"] * rho, a * q
    r, z = mesh["nodes"][:, 0], mesh["nodes"][:, 1]
    # angular average of exp(-h/(2 sigma^2)) in closed form: exp(-((r-r0)^2+(z-z0)^2)/(2 sigma^2)) * I0(r r0/sigma^2) e^{-r r0/sigma^2}
    g = np.exp(-((r - r0) ** 2 + (z - z0) ** 2) / (2 * sigma ** 2)) * ive(0, r * r0 / sigma ** 2)
    return M0 * g / (wM @ g)

def exposure_from_curve(t, C, C_ref):
    """Total time with C >= C_ref (linear interpolation of crossings), plus entry / exit times of every episode."""
    above = C >= C_ref
    starts, ends = [], []
    if above[0]:
        starts.append(t[0])
    for i in range(len(t) - 1):
        if (not above[i]) and above[i + 1]:
            starts.append(t[i] + (C_ref - C[i]) / (C[i + 1] - C[i]) * (t[i + 1] - t[i]))
        elif above[i] and (not above[i + 1]):
            ends.append(t[i] + (C[i] - C_ref) / (C[i] - C[i + 1]) * (t[i + 1] - t[i]))
    if above[-1]:
        ends.append(t[-1])              # still above at the end of the run (would be censored)
    starts, ends = np.array(starts), np.array(ends)
    return float(np.sum(ends - starts)) if len(starts) else 0.0, starts, ends

def half_life(t, M, M0):
    idx = np.nonzero(M <= 0.5 * M0)[0]
    if len(idx) == 0:
        return np.nan
    i = idx[0]
    if i == 0:
        return float(t[0])
    return float(t[i - 1] + (M[i - 1] - 0.5 * M0) / (M[i - 1] - M[i]) * (t[i] - t[i - 1]))

def simulate(a=BASELINE["a"], D=BASELINE["D"], P_ant=BASELINE["P_ant"], P_post=BASELINE["P_post"],
             rho=BASELINE["rho"], q=BASELINE["q"],
             h=0.20, dt=0.05, block_days=120.0, max_days=480.0,
             C_ref=FIXED["C_ref"], sigma=FIXED["sigma"], alpha=FIXED["alpha"],
             store_every=10, snapshots=(), mesh=None):
    """One fixed 500 ug injection. Returns a dict with exposure duration T and all the stored quantities."""
    t_wall = time.perf_counter()
    M0 = FIXED["M0"]
    if mesh is None:
        mesh = build_mesh(a, h, alpha=alpha)
    S = assemble(mesh, D, P_ant, P_post)
    c = bolus(mesh, S["wM"], a, rho, q, sigma=sigma, M0=M0)
    lu = spla.splu((S["B"] + dt * S["K"]).tocsc())      # factorised ONCE per (mesh, parameter set)
    B = S["B"]
    W = np.vstack([S["wmac"] / S["A_mac"] * 1000.0, S["wM"], S["loss"]])  # Cmac [ug/mL], M [ug], boundary loss rate [ug/day]
    nblock = int(round(block_days / dt))
    thr = C_ref / 1000.0                                   # ug/mm^3
    t_list, C_list, M_list = [0.0], [W[0] @ c], [W[1] @ c]
    Mout, Mout_list = 0.0, [0.0]
    min_rel = 0.0
    n = 0
    snap_steps = {int(round(d / dt)): d for d in snapshots}
    fields = {}
    if 0 in snap_steps:
        fields[0.0] = c * 1000.0
    status = "censored"
    horizon = 0.0
    while horizon < max_days - 1e-9:
        for _ in range(nblock):
            c = lu.solve(B @ c)
            n += 1
            v = W @ c
            Mout += dt * v[2]                              # same (backward-Euler) time integration as the solver
            t_list.append(n * dt); C_list.append(v[0]); M_list.append(v[1]); Mout_list.append(Mout)
            if n in snap_steps:
                fields[snap_steps[n]] = c * 1000.0          # ug/mL
            cm = c.min()
            if cm < 0:
                min_rel = min(min_rel, cm / c.max())
        horizon += block_days
        if c.max() < thr:
            status = "resolved"
            break
    t = np.array(t_list); Cm = np.array(C_list); M = np.array(M_list); Mo = np.array(Mout_list)
    T, starts, ends = exposure_from_curve(t, Cm, C_ref)
    E_mass = np.abs(M0 - M - Mo) / M0
    wm = well_mixed(a, P_ant, P_post)
    out = dict(
        T=T, n_intervals=len(starts), t_entry=float(starts[0]) if len(starts) else np.nan,
        t_exit=float(ends[-1]) if len(ends) else np.nan,
        t_half=half_life(t, M, M0), status=status, horizon=horizon,
        E_mass_max=float(E_mass.max()), min_rel_c=float(min_rel), c_max_end=float(c.max() * 1000.0),
        T_mix=wm["T_mix"], k_mix=wm["k_mix"], t_half_mix=wm["t_half_mix"], V_analytic=wm["V"],
        n_nodes=len(mesh["nodes"]), n_steps=n, runtime=time.perf_counter() - t_wall,
        t=t[::store_every], Cmac=Cm[::store_every], M=M[::store_every],
        t_full=t, Cmac_full=Cm, M_full=M,
    )
    if len(snapshots):
        fields[float(n * dt)] = c * 1000.0  # export final reached state, unchanged PDE
    out["mesh"] = mesh
    out["fields"] = fields
    return out

def build_rect_mesh(R, L, nr, nz, top_kind="lens"):
    """Structured triangular mesh of the cylinder [0,R]x[0,L] (separate verification geometry).
    Every wall is reflecting except the top (z=L) edges, which get `top_kind` ('lens' = reflecting, 'ant' = Robin)."""
    rr, zz = np.meshgrid(np.linspace(0, R, nr + 1), np.linspace(0, L, nz + 1), indexing="ij")
    nodes = np.column_stack([rr.ravel(), zz.ravel()])
    idx = np.arange((nr + 1) * (nz + 1)).reshape(nr + 1, nz + 1)
    t1 = np.column_stack([idx[:-1, :-1].ravel(), idx[1:, :-1].ravel(), idx[1:, 1:].ravel()])
    t2 = np.column_stack([idx[:-1, :-1].ravel(), idx[1:, 1:].ravel(), idx[:-1, 1:].ravel()])
    tri = np.vstack([t1, t2])
    bed, kind = [], []
    for i in range(nr):                      # bottom (z=0) and top (z=L)
        bed.append((idx[i, 0], idx[i + 1, 0])); kind.append("lens")
        bed.append((idx[i, nz], idx[i + 1, nz])); kind.append(top_kind)
    for j in range(nz):                      # axis (r=0) and outer wall (r=R)
        bed.append((idx[0, j], idx[0, j + 1])); kind.append("axis")
        bed.append((idx[nr, j], idx[nr, j + 1])); kind.append("lens")
    return dict(nodes=nodes, tri=tri, bedges=np.array(bed), kind=np.array(kind, dtype=object),
                is_mac=np.zeros(len(bed), dtype=bool), a=L, b=R, h=R / nr)