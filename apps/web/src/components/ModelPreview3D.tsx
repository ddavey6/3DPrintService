import { useEffect, useMemo, useRef, useState } from 'react';
import {
  checkPrinterFit,
  getModelExtension,
  parseSlicerFile,
  type ModelDimensions,
} from '@cv3dp/core';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { ThreeMFLoader } from 'three/examples/jsm/loaders/3MFLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';

export interface ModelPreview3DProps {
  file?: File | null;
  bytes?: Uint8Array | null;
  filename: string;
  swatchHex?: string;
  onDimensionsMeasured?: (dims: ModelDimensions) => void;
  onApplyScaleText?: (text: string) => void;
}

const SCALE_PRESETS = [0.5, 1, 1.25, 1.5] as const;

function countTriangles(root: THREE.Object3D): number {
  let tris = 0;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      const geo = obj.geometry as THREE.BufferGeometry;
      if (geo.index) {
        tris += Math.floor(geo.index.count / 3);
      } else if (geo.attributes.position) {
        tris += Math.floor(geo.attributes.position.count / 3);
      }
    }
  });
  return tris;
}

function disposeObject(root: THREE.Object3D) {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry?.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) m?.dispose();
    }
  });
}

function toExactArrayBuffer(u8: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(u8.byteLength);
  new Uint8Array(buf).set(u8);
  return buf;
}

function parseModelObject(
  ext: string,
  buffer: ArrayBuffer,
  swatchHex: string,
): THREE.Object3D {
  const matColor = /^#[0-9a-fA-F]{6}$/.test(swatchHex) ? swatchHex : '#0ea5a4';
  const defaultMat = new THREE.MeshStandardMaterial({
    color: matColor,
    roughness: 0.4,
    metalness: 0.06,
  });

  if (ext === '.stl') {
    const loader = new STLLoader();
    const geometry = loader.parse(buffer);
    geometry.computeVertexNormals();
    return new THREE.Mesh(geometry, defaultMat);
  }
  if (ext === '.obj') {
    const loader = new OBJLoader();
    const text = new TextDecoder('utf-8', { fatal: false }).decode(buffer);
    const group = loader.parse(text);
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.material = defaultMat.clone();
      }
    });
    defaultMat.dispose();
    return group;
  }
  if (ext === '.3mf') {
    const loader = new ThreeMFLoader();
    const group = loader.parse(buffer);
    // Bambu 3MF meshes may lack per-object materials — ensure crisp lighting
    let hasMesh = false;
    group.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        hasMesh = true;
        if (!obj.material) {
          obj.material = defaultMat.clone();
        }
        if (obj.geometry && !obj.geometry.attributes.normal) {
          obj.geometry.computeVertexNormals();
        }
      }
    });
    if (!hasMesh) {
      defaultMat.dispose();
      throw new Error('No 3D mesh geometry was found inside this 3MF file.');
    }
    defaultMat.dispose();
    return group;
  }
  defaultMat.dispose();
  throw new Error('Interactive preview supports .stl, .3mf, and .obj files.');
}

export function ModelPreview3D({
  file,
  bytes,
  filename,
  swatchHex = '#0ea5a4',
  onDimensionsMeasured,
  onApplyScaleText,
}: ModelPreview3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const resetRef = useRef<(() => void) | null>(null);
  const renderRef = useRef<(() => void) | null>(null);
  const modelRootRef = useRef<THREE.Object3D | null>(null);
  const onDimsRef = useRef(onDimensionsMeasured);
  onDimsRef.current = onDimensionsMeasured;

  const ext = useMemo(() => getModelExtension(filename), [filename]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dims, setDims] = useState<ModelDimensions | null>(null);
  const [scale, setScale] = useState<number>(1);
  const [wireframe, setWireframe] = useState(false);
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [webglFallback, setWebglFallback] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let renderer: THREE.WebGLRenderer | null = null;
    let controls: OrbitControls | null = null;
    let scene: THREE.Scene | null = null;
    let rafId = 0;
    let resizeObs: ResizeObserver | null = null;
    let localThumbUrl: string | null = null;

    setLoading(true);
    setError(null);
    setDims(null);
    setWebglFallback(false);
    setThumbUrl(null);
    setScale(1);

    if (ext === '.step' || ext === '.stp') {
      setLoading(false);
      return;
    }

    const loadAndRender = async () => {
      try {
        let u8: Uint8Array;
        if (bytes && bytes.byteLength > 0) {
          u8 = bytes;
        } else if (file) {
          u8 = new Uint8Array(await file.arrayBuffer());
        } else {
          if (!cancelled) setLoading(false);
          return;
        }
        if (cancelled) return;

        // Extract optional Bambu .3mf thumbnail for WebGL fallback
        if (ext === '.3mf') {
          try {
            const parsed = parseSlicerFile(filename, u8);
            if (parsed.thumbnailBytes && parsed.thumbnailBytes.byteLength > 0) {
              const tCopy = new Uint8Array(new ArrayBuffer(parsed.thumbnailBytes.byteLength));
              tCopy.set(parsed.thumbnailBytes);
              localThumbUrl = URL.createObjectURL(new Blob([tCopy], { type: 'image/png' }));
              if (!cancelled) setThumbUrl(localThumbUrl);
            }
          } catch {
            // ignore thumbnail fallback errors
          }
        }

        const root = parseModelObject(ext, toExactArrayBuffer(u8), swatchHex);
        if (cancelled) {
          disposeObject(root);
          return;
        }

        // Convert Z-up (3D printing convention: STL & 3MF) to Three.js Y-up; keep OBJ Y-up.
        const isZUp = ext === '.stl' || ext === '.3mf';
        if (isZUp) {
          root.rotation.x = -Math.PI / 2;
        }
        root.updateMatrixWorld(true);

        const rawBox = new THREE.Box3().setFromObject(root);
        const size = new THREE.Vector3();
        rawBox.getSize(size);
        const center = new THREE.Vector3();
        rawBox.getCenter(center);

        // Seat model centered on X/Z with bottom at Y=0
        root.position.set(-center.x, -rawBox.min.y, -center.z);
        root.updateMatrixWorld(true);

        const measured: ModelDimensions = {
          xMm: Math.max(0.1, Math.round(size.x * 10) / 10),
          yMm: Math.max(0.1, Math.round(size.z * 10) / 10),
          zMm: Math.max(0.1, Math.round(size.y * 10) / 10),
          triangleCount: countTriangles(root),
        };

        // Attempt WebGL render
        const mount = mountRef.current;
        if (!mount) {
          disposeObject(root);
          setDims(measured);
          onDimsRef.current?.(measured);
          setLoading(false);
          return;
        }

        try {
          renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
        } catch {
          disposeObject(root);
          setWebglFallback(true);
          setDims(measured);
          onDimsRef.current?.(measured);
          setLoading(false);
          return;
        }

        const width = Math.max(260, mount.clientWidth || 480);
        const height = Math.max(240, mount.clientHeight || 300);
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.setSize(width, height);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        mount.innerHTML = '';
        mount.appendChild(renderer.domElement);

        scene = new THREE.Scene();
        const isDark = document.documentElement.dataset.theme === 'dark';
        scene.background = new THREE.Color(isDark ? '#111d27' : '#eef6fa');

        const hemi = new THREE.HemisphereLight('#ffffff', isDark ? '#243544' : '#dbeafe', 1.25);
        scene.add(hemi);
        const dir1 = new THREE.DirectionalLight('#ffffff', 1.15);
        dir1.position.set(140, 220, 160);
        scene.add(dir1);
        const dir2 = new THREE.DirectionalLight(isDark ? '#bae6fd' : '#e0f2fe', 0.55);
        dir2.position.set(-140, 90, -120);
        scene.add(dir2);

        // Build plate grid (256 mm X2D reference)
        const gridSize = Math.max(256, Math.ceil(Math.max(measured.xMm, measured.yMm) * 1.4));
        const grid = new THREE.GridHelper(
          gridSize,
          16,
          isDark ? '#2b4255' : '#94b8c8',
          isDark ? '#1a2a38' : '#d8e7ef',
        );
        grid.position.y = -0.1;
        scene.add(grid);

        const pivot = new THREE.Group();
        pivot.add(root);
        modelRootRef.current = root;
        scene.add(pivot);

        const camera = new THREE.PerspectiveCamera(42, width / height, 0.5, 10000);
        controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = false;

        const renderFrame = () => {
          if (cancelled || !renderer || !scene || !controls) return;
          renderer.render(scene, camera);
        };
        let renderPending = false;
        const requestRender = () => {
          if (cancelled || renderPending) return;
          renderPending = true;
          rafId = requestAnimationFrame(() => {
            renderPending = false;
            renderFrame();
          });
        };
        renderRef.current = requestRender;

        const maxDim = Math.max(measured.xMm, measured.yMm, measured.zMm, 10);
        const targetY = measured.zMm * 0.45;

        const resetCamera = () => {
          const dist = maxDim * 1.9;
          camera.position.set(dist * 0.85, dist * 0.65, dist * 0.95);
          controls!.target.set(0, targetY, 0);
          controls!.update();
          requestRender();
        };
        resetCamera();
        resetRef.current = resetCamera;

        controls.addEventListener('change', requestRender);
        renderFrame();
        setLoading(false);
        setDims(measured);
        onDimsRef.current?.(measured);

        resizeObs = new ResizeObserver(() => {
          if (!mount || !renderer) return;
          const w = Math.max(200, mount.clientWidth);
          const h = Math.max(220, mount.clientHeight);
          camera.aspect = w / h;
          camera.updateProjectionMatrix();
          renderer.setSize(w, h);
          requestRender();
        });
        resizeObs.observe(mount);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Unable to preview this 3D file.');
          setLoading(false);
        }
      }
    };

    void loadAndRender();

    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
      resizeObs?.disconnect();
      renderRef.current = null;
      controls?.dispose();
      if (modelRootRef.current) {
        disposeObject(modelRootRef.current);
        modelRootRef.current = null;
      }
      renderer?.dispose();
      if (mountRef.current) mountRef.current.innerHTML = '';
      if (localThumbUrl) URL.revokeObjectURL(localThumbUrl);
    };
  }, [file, bytes, filename, ext, swatchHex]);

  // Toggle wireframe cleanly without recreating WebGL context
  useEffect(() => {
    const root = modelRootRef.current;
    if (!root) return;
    root.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if ('wireframe' in m) {
            (m as THREE.MeshStandardMaterial).wireframe = wireframe;
          }
        }
      }
    });
    renderRef.current?.();
  }, [wireframe]);

  if (ext === '.step' || ext === '.stp') {
    return (
      <div className="callout small">
        <strong>{filename}</strong> is a CAD STEP file. Interactive browser preview supports <code>.stl</code>, <code>.3mf</code>, and <code>.obj</code>; your STEP file is accepted safely and will be opened directly in Bambu Studio during quote review.
      </div>
    );
  }

  const scaledDims = dims
    ? {
        xMm: Math.round(dims.xMm * scale * 10) / 10,
        yMm: Math.round(dims.yMm * scale * 10) / 10,
        zMm: Math.round(dims.zMm * scale * 10) / 10,
      }
    : null;
  const fit = scaledDims ? checkPrinterFit(scaledDims) : null;

  return (
    <div className="viewer-card stack-sm" data-testid="model-preview-3d">
      <div className="row-between" style={{ gap: '8px', flexWrap: 'wrap' }}>
        <div className="small">
          <strong>3D Preview:</strong> <span className="mono">{filename}</span>
        </div>
        <div className="row" style={{ gap: '6px' }}>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => setWireframe((w) => !w)}
            disabled={loading || webglFallback}
          >
            {wireframe ? 'Solid' : 'Wireframe'}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => resetRef.current?.()}
            disabled={loading || webglFallback}
          >
            Reset View
          </button>
        </div>
      </div>

      {webglFallback ? (
        <div className="viewer-fallback">
          {thumbUrl ? (
            <img src={thumbUrl} alt={`Preview of ${filename}`} className="viewer-thumb" />
          ) : (
            <p className="small muted">WebGL 3D view is unavailable on this device, but file dimensions were measured below.</p>
          )}
        </div>
      ) : (
        <div className="viewer-canvas-wrap">
          <div ref={mountRef} className="viewer-canvas" />
          {loading && <div className="viewer-overlay small muted">Loading 3D mesh...</div>}
          {error && <div className="viewer-overlay callout callout-danger small">{error}</div>}
          {!loading && !error && (
            <div className="viewer-hint xsmall">Drag to rotate · Scroll/pinch to zoom</div>
          )}
        </div>
      )}

      {scaledDims && fit && (
        <div className="stack-sm">
          <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
            <div className="mono small" data-testid="viewer-dimensions">
              {scaledDims.xMm} × {scaledDims.yMm} × {scaledDims.zMm} mm
              {dims?.triangleCount ? ` · ${dims.triangleCount.toLocaleString('en-CA')} tris` : ''}
            </div>
            <div className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
              <span className={`badge ${fit.fitsX2DSingle ? 'badge-ok' : 'badge-danger'}`}>
                X2D {fit.fitsX2DSingle ? 'Fits' : 'Too Large'}
              </span>
              <span className={`badge ${fit.fitsA1Mini ? 'badge-ok' : 'badge-warn'}`}>
                A1 Mini {fit.fitsA1Mini ? 'Fits' : 'Exceeds'}
              </span>
            </div>
          </div>

          <div className="row-between" style={{ flexWrap: 'wrap', gap: '8px' }}>
            <div className="row" style={{ gap: '6px', flexWrap: 'wrap' }}>
              <span className="xsmall muted">Preview scale:</span>
              {SCALE_PRESETS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className={`chip${scale === s ? ' active' : ''}`}
                  style={{ minHeight: '30px', padding: '0 10px', fontSize: '0.78rem' }}
                  onClick={() => setScale(s)}
                >
                  {Math.round(s * 100)}%
                </button>
              ))}
            </div>
            {onApplyScaleText && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() =>
                  onApplyScaleText(
                    `${Math.round(scale * 100)}% scale (${scaledDims.xMm}×${scaledDims.yMm}×${scaledDims.zMm} mm)`,
                  )
                }
              >
                Use dimensions in quote
              </button>
            )}
          </div>
          <p className="xsmall muted">{fit.summary}</p>
        </div>
      )}
    </div>
  );
}

export default ModelPreview3D;
