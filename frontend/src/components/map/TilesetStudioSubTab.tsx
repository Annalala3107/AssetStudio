import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BrickWall,
  Check,
  Code2,
  Copy,
  Download,
  Eraser,
  Flashlight,
  Grid2x2,
  LayoutGrid,
  Sparkles,
  Upload,
  User,
} from 'lucide-react';
import { readFileAsDataUrl } from '../../api/client';
import { base64ToUint8Array, GodotDirHandle } from '../../utils/godotFs';
import {
  dataUrlToImage,
  exportMapFilesToGodotOrZip,
  generateSobelNormalMap,
  MAP_COLOR_PRESET_LABELS,
  MapColorPreset,
  MapExportEntry,
  sanitizeSlug,
} from '../../utils/mapStudioEngine';
import {
  BIT_E,
  BIT_N,
  BIT_NE,
  BIT_NW,
  BIT_S,
  BIT_SE,
  BIT_SW,
  BIT_W,
  buildGodot47TileSetTres,
  buildRoomTemplateTscn,
  buildWorldGrungeShader,
  extractWallSplitParts,
  generateBlob47Atlas,
  generateGroundScatterAtlas,
  generateWallObliqueAtlas,
  MASK_TO_BLOB47,
  normalizeBlobMask,
  TerrainRole,
} from '../../utils/tilesetStudioEngine';
import type { ToastKind } from '../lucian/LucianToastStack';

type ToolMode = 'scatter' | 'blob47' | 'walls' | 'export';

interface Props {
  godotDirHandle: GodotDirHandle | null;
  incomingImage: { dataUrl: string; name: string; ts: number } | null;
  onNotify: (kind: ToastKind, title: string, subtitle?: string) => void;
}

const PG_COLS = 10;
const PG_ROWS = 8;

function makeSamplePlayground(): Uint8Array {
  const g = new Uint8Array(PG_COLS * PG_ROWS);
  const set = (x: number, y: number) => {
    if (x >= 0 && y >= 0 && x < PG_COLS && y < PG_ROWS) g[y * PG_COLS + x] = 1;
  };
  for (let x = 2; x <= 6; x += 1) set(x, 2);
  for (let x = 2; x <= 5; x += 1) set(x, 3);
  set(2, 4);
  set(3, 4);
  set(4, 4);
  set(3, 5);
  set(7, 5);
  set(7, 6);
  set(6, 6);
  return g;
}

function makeProceduralTexture(kind: 'floor' | 'terrain' | 'wallTop' | 'wallFront'): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  if (kind === 'floor') {
    ctx.fillStyle = '#3b3733';
    ctx.fillRect(0, 0, 128, 128);
    // 4 rows of stone bricks -> 2 rows per 64px tile (Map 0 density)
    for (let row = 0; row < 4; row += 1) {
      const y = row * 32;
      const shift = row % 2 === 1 ? 32 : 0;
      for (let col = -1; col < 3; col += 1) {
        const x = col * 64 + shift;
        ctx.fillStyle = (row + col) % 2 === 0 ? '#47423d' : '#3d3834';
        ctx.fillRect(x + 2, y + 2, 60, 28);
        ctx.strokeStyle = '#0b0b0d';
        ctx.lineWidth = 3;
        ctx.strokeRect(x + 1.5, y + 1.5, 61, 29);
      }
    }
  } else if (kind === 'terrain') {
    ctx.fillStyle = '#181a1f';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = 'rgba(74, 55, 40, 0.25)';
    for (let i = 0; i < 18; i += 1) {
      ctx.beginPath();
      ctx.ellipse((i * 37) % 128, (i * 53) % 128, 18, 9, 0.25, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = 'rgba(190, 195, 210, 0.14)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 8; i += 1) {
      ctx.beginPath();
      ctx.moveTo((i * 23) % 128, (i * 17) % 128);
      ctx.lineTo(((i * 23) % 128) + 28, ((i * 17) % 128) + 6);
      ctx.stroke();
    }
  } else if (kind === 'wallTop') {
    ctx.fillStyle = '#2d2824';
    ctx.fillRect(0, 0, 128, 128);
    ctx.strokeStyle = '#0b0b0d';
    ctx.lineWidth = 3;
    ctx.strokeRect(2, 2, 60, 124);
    ctx.strokeRect(66, 2, 60, 124);
  } else {
    ctx.fillStyle = '#4e4740';
    ctx.fillRect(0, 0, 128, 128);
    for (let row = 0; row < 4; row += 1) {
      const y = row * 32;
      const shift = row % 2 === 1 ? 32 : 0;
      for (let col = -1; col < 3; col += 1) {
        const x = col * 64 + shift;
        ctx.fillStyle = (row + col) % 2 === 0 ? '#5b5249' : '#4a433c';
        ctx.fillRect(x + 2, y + 2, 60, 28);
        ctx.strokeStyle = '#0b0b0d';
        ctx.lineWidth = 3;
        ctx.strokeRect(x + 1.5, y + 1.5, 61, 29);
      }
    }
  }
  return c;
}

export default function TilesetStudioSubTab({ godotDirHandle, incomingImage, onNotify }: Props) {
  const [tool, setTool] = useState<ToolMode>('scatter');

  // Shared color preset & floor/set naming
  const [colorPreset, setColorPreset] = useState<MapColorPreset>('floor1_oil_rust');
  const [floorSlug, setFloorSlug] = useState('floor1');
  const [setName, setSetName] = useState('f1_slums');
  const [roomName, setRoomName] = useState('room1');

  // Tool 1: Ground Scatter Slicer
  const [floorSrcImg, setFloorSrcImg] = useState<HTMLImageElement | null>(null);
  const [sourceScale, setSourceScale] = useState(1.0);
  const [gridDim, setGridDim] = useState<4 | 8>(4);
  const [variationEnabled, setVariationEnabled] = useState(true);
  const [showScaleGuide, setShowScaleGuide] = useState(true);

  // Tool 2: Blob 47 Auto-Tile
  const [terrainSrcImg, setTerrainSrcImg] = useState<HTMLImageElement | null>(null);
  const [terrainName, setTerrainName] = useState('oil_trench');
  const [terrainRole, setTerrainRole] = useState<TerrainRole>('pit');
  const [edgeRoughness, setEdgeRoughness] = useState(4);
  const [insetMargin, setInsetMargin] = useState(6);
  const [inkOutlinePx, setInkOutlinePx] = useState(3);
  const [rimShadow, setRimShadow] = useState(0.55);
  const [blobSeed, setBlobSeed] = useState(7);

  // Tool 3: Wall 64x128 Oblique Builder
  const [wallMode, setWallMode] = useState<'dual' | 'split'>('dual');
  const [wallTopImg, setWallTopImg] = useState<HTMLImageElement | null>(null);
  const [wallFrontImg, setWallFrontImg] = useState<HTMLImageElement | null>(null);
  const [wallCombinedImg, setWallCombinedImg] = useState<HTMLImageElement | null>(null);
  const [wallSplitRatio, setWallSplitRatio] = useState(0.5);
  const [wallInkPx, setWallInkPx] = useState(3);
  const [showWallOverlay, setShowWallOverlay] = useState(true);

  // Tool 4: Normal Map & Godot 4.7 Export
  const [normalEnabled, setNormalEnabled] = useState(true);
  const [normalStrength, setNormalStrength] = useState(1.0);
  const [normalBlur, setNormalBlur] = useState(1);
  const [includeShader, setIncludeShader] = useState(true);
  const [includeRoomTemplate, setIncludeRoomTemplate] = useState(true);
  const [packFloor, setPackFloor] = useState(true);
  const [packTerrain, setPackTerrain] = useState(true);
  const [packWalls, setPackWalls] = useState(true);
  const [previewFile, setPreviewFile] = useState<'tres' | 'shader' | 'tscn' | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [busy, setBusy] = useState(false);

  // Live Playground state
  const [pgGrid, setPgGrid] = useState<Uint8Array>(() => makeSamplePlayground());
  const [flashlightOn, setFlashlightOn] = useState(false);
  const pgLightRef = useRef({ x: 320, y: 240 });
  const pgPaintRef = useRef<{ active: boolean; val: number }>({ active: false, val: 1 });

  // Procedural fallback buffers (so UI is alive & testable immediately before uploading)
  const fallbackBuffers = useMemo(
    () => ({
      floor: makeProceduralTexture('floor'),
      terrain: makeProceduralTexture('terrain'),
      wallTop: makeProceduralTexture('wallTop'),
      wallFront: makeProceduralTexture('wallFront'),
    }),
    [],
  );

  // Canvas refs
  const scaleGuideCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const floorAtlasRef = useRef<HTMLCanvasElement | null>(null);
  const blobAtlasRef = useRef<HTMLCanvasElement | null>(null);
  const wallAtlasRef = useRef<HTMLCanvasElement | null>(null);
  const wallSplitCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const playgroundCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const normFloorRef = useRef<HTMLCanvasElement | null>(null);
  const normTerrainRef = useRef<HTMLCanvasElement | null>(null);
  const normWallRef = useRef<HTMLCanvasElement | null>(null);

  const generatedFloorRef = useRef<HTMLCanvasElement | null>(null);
  const generatedBlobRef = useRef<HTMLCanvasElement | null>(null);
  const generatedWallRef = useRef<HTMLCanvasElement | null>(null);
  const generatedBlobNormalRef = useRef<HTMLCanvasElement | null>(null);
  const lastIncomingTsRef = useRef(0);

  // Load dropped/pasted image into current sub-tool
  useEffect(() => {
    if (!incomingImage || incomingImage.ts === lastIncomingTsRef.current) return;
    lastIncomingTsRef.current = incomingImage.ts;
    dataUrlToImage(incomingImage.dataUrl)
      .then((img) => {
        if (tool === 'blob47') {
          setTerrainSrcImg(img);
          onNotify('ok', `Đã nạp vật liệu Auto-Tile (${img.naturalWidth}×${img.naturalHeight})`);
        } else if (tool === 'walls') {
          setWallCombinedImg(img);
          setWallMode('split');
          onNotify('ok', `Đã nạp ảnh tường gộp (${img.naturalWidth}×${img.naturalHeight})`);
        } else {
          setFloorSrcImg(img);
          onNotify('ok', `Đã nạp ảnh sàn (${img.naturalWidth}×${img.naturalHeight})`);
        }
      })
      .catch(() => onNotify('err', 'Không giải mã được ảnh vừa thả'));
  }, [incomingImage, onNotify, tool]);

  // Hotkey [F] toggles Flashlight on Playground
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setFlashlightOn((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Build Floor Scatter Atlas + Scale Guide
  const rebuildFloor = useCallback(() => {
    const src = floorSrcImg || fallbackBuffers.floor;
    const atlas = generateGroundScatterAtlas({
      source: src,
      sourceScale,
      gridDim,
      variationEnabled,
      colorPreset,
    });
    generatedFloorRef.current = atlas;

    if (floorAtlasRef.current) {
      floorAtlasRef.current.width = atlas.width;
      floorAtlasRef.current.height = atlas.height;
      floorAtlasRef.current.getContext('2d')!.drawImage(atlas, 0, 0);
    }

    if (scaleGuideCanvasRef.current) {
      const sg = scaleGuideCanvasRef.current;
      sg.width = 256;
      sg.height = 192;
      const ctx = sg.getContext('2d')!;
      ctx.clearRect(0, 0, 256, 192);
      ctx.drawImage(atlas, 0, 0, 256, 192, 0, 0, 256, 192);
      if (showScaleGuide) {
        // 64x64 grid + 32px ticks
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.55)';
        ctx.lineWidth = 1;
        for (let x = 0; x <= 256; x += 64) {
          ctx.beginPath();
          ctx.moveTo(x + 0.5, 0);
          ctx.lineTo(x + 0.5, 192);
          ctx.stroke();
        }
        for (let y = 0; y <= 192; y += 64) {
          ctx.beginPath();
          ctx.moveTo(0, y + 0.5);
          ctx.lineTo(256, y + 0.5);
          ctx.stroke();
        }
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.45)';
        ctx.setLineDash([3, 3]);
        for (let x = 32; x < 256; x += 64) {
          ctx.beginPath();
          ctx.moveTo(x + 0.5, 0);
          ctx.lineTo(x + 0.5, 192);
          ctx.stroke();
        }
        for (let y = 32; y < 192; y += 64) {
          ctx.beginPath();
          ctx.moveTo(0, y + 0.5);
          ctx.lineTo(256, y + 0.5);
          ctx.stroke();
        }
        ctx.setLineDash([]);
        // Player Ghost 64x96px
        const gx = 96;
        const gy = 64;
        ctx.fillStyle = 'rgba(167, 139, 250, 0.55)';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(gx, gy, 64, 96);
        ctx.beginPath();
        ctx.arc(gx + 32, gy + 20, 13, 0, Math.PI * 2);
        ctx.fill();
        ctx.beginPath();
        ctx.roundRect(gx + 15, gy + 36, 34, 36, 6);
        ctx.fill();
        ctx.fillRect(gx + 19, gy + 72, 10, 22);
        ctx.fillRect(gx + 35, gy + 72, 10, 22);
        ctx.font = 'bold 10px monospace';
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.fillText('64×96', gx + 32, gy - 4);
      }
    }
  }, [colorPreset, fallbackBuffers.floor, floorSrcImg, gridDim, showScaleGuide, sourceScale, variationEnabled]);

  // Build Blob 47 Atlas
  const rebuildBlob47 = useCallback(() => {
    const src = terrainSrcImg || fallbackBuffers.terrain;
    const atlas = generateBlob47Atlas({
      source: src,
      edgeRoughness,
      insetMargin,
      inkOutlinePx,
      rimShadow,
      seed: blobSeed,
      colorPreset,
    });
    generatedBlobRef.current = atlas;
    if (blobAtlasRef.current) {
      blobAtlasRef.current.width = atlas.width;
      blobAtlasRef.current.height = atlas.height;
      blobAtlasRef.current.getContext('2d')!.drawImage(atlas, 0, 0);
    }
    if (normalEnabled) {
      generatedBlobNormalRef.current = generateSobelNormalMap(atlas, normalStrength, normalBlur);
    } else {
      generatedBlobNormalRef.current = null;
    }
  }, [
    blobSeed,
    colorPreset,
    edgeRoughness,
    fallbackBuffers.terrain,
    inkOutlinePx,
    insetMargin,
    normalBlur,
    normalEnabled,
    normalStrength,
    rimShadow,
    terrainSrcImg,
  ]);

  // Build Wall 64x128 Atlas
  const rebuildWalls = useCallback(() => {
    let topSrc: HTMLImageElement | HTMLCanvasElement = wallTopImg || fallbackBuffers.wallTop;
    let frontSrc: HTMLImageElement | HTMLCanvasElement = wallFrontImg || fallbackBuffers.wallFront;

    if (wallMode === 'split' && wallCombinedImg) {
      const split = extractWallSplitParts(wallCombinedImg, wallSplitRatio);
      topSrc = split.topCanvas;
      frontSrc = split.frontCanvas;
      if (wallSplitCanvasRef.current) {
        const sc = wallSplitCanvasRef.current;
        const maxW = 320;
        const ratio = Math.min(1, maxW / Math.max(1, wallCombinedImg.naturalWidth));
        sc.width = Math.max(64, Math.round(wallCombinedImg.naturalWidth * ratio));
        sc.height = Math.max(64, Math.round(wallCombinedImg.naturalHeight * ratio));
        const sctx = sc.getContext('2d')!;
        sctx.drawImage(wallCombinedImg, 0, 0, sc.width, sc.height);
        const sy = Math.round(sc.height * wallSplitRatio);
        sctx.strokeStyle = '#facc15';
        sctx.lineWidth = 2;
        sctx.setLineDash([6, 4]);
        sctx.beginPath();
        sctx.moveTo(0, sy);
        sctx.lineTo(sc.width, sy);
        sctx.stroke();
        sctx.setLineDash([]);
      }
    }

    const atlas = generateWallObliqueAtlas({
      topCapSource: topSrc,
      frontFaceSource: frontSrc,
      inkOutlinePx: wallInkPx,
      colorPreset,
    });
    generatedWallRef.current = atlas;

    if (wallAtlasRef.current) {
      const c = wallAtlasRef.current;
      c.width = atlas.width;
      c.height = atlas.height;
      const ctx = c.getContext('2d')!;
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(atlas, 0, 0);
      if (showWallOverlay) {
        ctx.save();
        for (let col = 0; col < 8; col += 1) {
          // Row 0: 100% physics + occlusion
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.8)';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(col * 64 + 1, 1, 62, 62);
          if (col === 5) {
            // y_sort_origin = 28 -> pixel y = 32 + 28 = 60
            ctx.strokeStyle = '#22c55e';
            ctx.beginPath();
            ctx.moveTo(col * 64, 60);
            ctx.lineTo(col * 64 + 64, 60);
            ctx.stroke();
          }
          // Row 1: 65% top physics (-32..10 -> height 42px) + y_sort_origin = 20 (y = 64+52 = 116)
          ctx.fillStyle = 'rgba(56, 189, 248, 0.2)';
          ctx.fillRect(col * 64, 64, 64, 42);
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.9)';
          ctx.strokeRect(col * 64 + 1, 65, 62, 40);
          ctx.strokeStyle = '#22c55e';
          ctx.beginPath();
          ctx.moveTo(col * 64, 116);
          ctx.lineTo(col * 64 + 64, 116);
          ctx.stroke();
        }
        ctx.restore();
      }
    }
  }, [
    colorPreset,
    fallbackBuffers.wallFront,
    fallbackBuffers.wallTop,
    showWallOverlay,
    wallCombinedImg,
    wallFrontImg,
    wallInkPx,
    wallMode,
    wallSplitRatio,
    wallTopImg,
  ]);

  // Render Live 10x8 Auto-Tile Playground (with optional Flashlight [F] Normal Map test)
  const renderPlayground = useCallback(() => {
    const canvas = playgroundCanvasRef.current;
    const floorAtlas = generatedFloorRef.current;
    const blobAtlas = generatedBlobRef.current;
    if (!canvas || !floorAtlas || !blobAtlas) return;

    const w = PG_COLS * 64;
    const h = PG_ROWS * 64;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const ctx = canvas.getContext('2d')!;

    // Compose scene diffuse onto an offscreen canvas so Flashlight can light it cleanly
    const scene = document.createElement('canvas');
    scene.width = w;
    scene.height = h;
    const sctx = scene.getContext('2d')!;

    const dim = gridDim;
    for (let y = 0; y < PG_ROWS; y += 1) {
      for (let x = 0; x < PG_COLS; x += 1) {
        const fc = (x * 3 + y * 5) % dim;
        const fr = (y * 2 + x) % dim;
        sctx.drawImage(floorAtlas, fc * 64, fr * 64, 64, 64, x * 64, y * 64, 64, 64);
      }
    }

    const at = (x: number, y: number) =>
      x >= 0 && y >= 0 && x < PG_COLS && y < PG_ROWS && pgGrid[y * PG_COLS + x] === 1;

    for (let y = 0; y < PG_ROWS; y += 1) {
      for (let x = 0; x < PG_COLS; x += 1) {
        if (!at(x, y)) continue;
        let raw = 0;
        if (at(x, y - 1)) raw |= BIT_N;
        if (at(x + 1, y - 1)) raw |= BIT_NE;
        if (at(x + 1, y)) raw |= BIT_E;
        if (at(x + 1, y + 1)) raw |= BIT_SE;
        if (at(x, y + 1)) raw |= BIT_S;
        if (at(x - 1, y + 1)) raw |= BIT_SW;
        if (at(x - 1, y)) raw |= BIT_W;
        if (at(x - 1, y - 1)) raw |= BIT_NW;
        const cell = MASK_TO_BLOB47.get(normalizeBlobMask(raw));
        if (!cell) continue;
        sctx.drawImage(
          blobAtlas,
          cell.col * 64,
          cell.row * 64,
          64,
          64,
          x * 64,
          y * 64,
          64,
          64,
        );
      }
    }

    if (!flashlightOn) {
      ctx.drawImage(scene, 0, 0);
      // Subtle grid lines for painting clarity
      ctx.strokeStyle = 'rgba(255,255,255,0.08)';
      ctx.lineWidth = 1;
      for (let x = 0; x <= w; x += 64) {
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, h);
        ctx.stroke();
      }
      for (let y = 0; y <= h; y += 64) {
        ctx.beginPath();
        ctx.moveTo(0, y + 0.5);
        ctx.lineTo(w, y + 0.5);
        ctx.stroke();
      }
      return;
    }

    // Flashlight [F] Normal-Mapped Oil Lamp Pass on Playground
    const lp = pgLightRef.current;
    const radius = 250;
    const lightZ = 75;
    const sd = sctx.getImageData(0, 0, w, h);
    const data = sd.data;

    let normData: Uint8ClampedArray | null = null;
    if (normalEnabled && generatedBlobNormalRef.current) {
      const nScene = document.createElement('canvas');
      nScene.width = w;
      nScene.height = h;
      const nctx = nScene.getContext('2d')!;
      nctx.fillStyle = '#8080ff';
      nctx.fillRect(0, 0, w, h);
      const nb = generatedBlobNormalRef.current;
      for (let y = 0; y < PG_ROWS; y += 1) {
        for (let x = 0; x < PG_COLS; x += 1) {
          if (!at(x, y)) continue;
          let raw = 0;
          if (at(x, y - 1)) raw |= BIT_N;
          if (at(x + 1, y - 1)) raw |= BIT_NE;
          if (at(x + 1, y)) raw |= BIT_E;
          if (at(x + 1, y + 1)) raw |= BIT_SE;
          if (at(x, y + 1)) raw |= BIT_S;
          if (at(x - 1, y + 1)) raw |= BIT_SW;
          if (at(x - 1, y)) raw |= BIT_W;
          if (at(x - 1, y - 1)) raw |= BIT_NW;
          const cell = MASK_TO_BLOB47.get(normalizeBlobMask(raw));
          if (cell) {
            nctx.drawImage(nb, cell.col * 64, cell.row * 64, 64, 64, x * 64, y * 64, 64, 64);
          }
        }
      }
      normData = nctx.getImageData(0, 0, w, h).data;
    }

    for (let y = 0; y < h; y += 1) {
      const ly = lp.y - y;
      const ly2 = ly * ly;
      for (let x = 0; x < w; x += 1) {
        const o = (y * w + x) * 4;
        const lx = lp.x - x;
        const dist2 = lx * lx + ly2;
        const dist = Math.sqrt(dist2 + lightZ * lightZ);
        let ndotl = 1;
        if (normData) {
          const nx = (normData[o] / 255) * 2 - 1;
          const ny = (normData[o + 1] / 255) * 2 - 1;
          const nz = (normData[o + 2] / 255) * 2 - 1;
          ndotl = Math.max(0, (nx * lx + ny * ly + nz * lightZ) / dist);
        }
        const normDist = Math.sqrt(dist2) / radius;
        const atten = Math.max(0, 1 - normDist * normDist);
        const amt = atten * ndotl * 1.45;
        const amb = 0.16;
        data[o] = Math.min(255, Math.round(data[o] * (amb + amt * 1.0)));
        data[o + 1] = Math.min(255, Math.round(data[o + 1] * (amb + amt * 0.84)));
        data[o + 2] = Math.min(255, Math.round(data[o + 2] * (amb + amt * 0.56)));
      }
    }
    ctx.putImageData(sd, 0, 0);
    ctx.save();
    ctx.fillStyle = '#ffd28a';
    ctx.beginPath();
    ctx.arc(lp.x, lp.y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }, [flashlightOn, gridDim, normalEnabled, pgGrid]);

  // Rebuild normal preview canvases when on Export tool
  const rebuildNormalPreviews = useCallback(() => {
    if (tool !== 'export' || !normalEnabled) return;
    const drawNorm = (src: HTMLCanvasElement | null, target: HTMLCanvasElement | null) => {
      if (!src || !target) return;
      const n = generateSobelNormalMap(src, normalStrength, normalBlur);
      target.width = n.width;
      target.height = n.height;
      target.getContext('2d')!.drawImage(n, 0, 0);
    };
    drawNorm(generatedFloorRef.current, normFloorRef.current);
    drawNorm(generatedBlobRef.current, normTerrainRef.current);
    drawNorm(generatedWallRef.current, normWallRef.current);
  }, [normalBlur, normalEnabled, normalStrength, tool]);

  useEffect(() => {
    rebuildFloor();
    rebuildBlob47();
    rebuildWalls();
    renderPlayground();
    rebuildNormalPreviews();
  }, [tool, rebuildFloor, rebuildBlob47, rebuildWalls, renderPlayground, rebuildNormalPreviews]);

  // Paint on Live Playground
  const paintPlaygroundCell = (e: React.PointerEvent<HTMLCanvasElement>, val: number) => {
    const c = playgroundCanvasRef.current!;
    const r = c.getBoundingClientRect();
    const x = Math.floor((((e.clientX - r.left) / r.width) * c.width) / 64);
    const y = Math.floor((((e.clientY - r.top) / r.height) * c.height) / 64);
    if (x < 0 || y < 0 || x >= PG_COLS || y >= PG_ROWS) return;
    const idx = y * PG_COLS + x;
    if (pgGrid[idx] === val) return;
    const next = new Uint8Array(pgGrid);
    next[idx] = val;
    setPgGrid(next);
  };

  const tresCode = useMemo(
    () =>
      buildGodot47TileSetTres({
        floorSlug,
        setName,
        terrainName,
        terrainRole,
        floorGridDim: gridDim,
        includeFloor: packFloor,
        includeTerrain: packTerrain,
        includeWalls: packWalls,
        normalEnabled,
      }),
    [floorSlug, setName, terrainName, terrainRole, gridDim, packFloor, packTerrain, packWalls, normalEnabled],
  );
  const shaderCode = useMemo(() => buildWorldGrungeShader(), []);
  const tscnCode = useMemo(
    () => buildRoomTemplateTscn(floorSlug, setName, roomName, includeShader),
    [floorSlug, setName, roomName, includeShader],
  );

  const handleExportPackage = async () => {
    if (!packFloor && !packTerrain && !packWalls) {
      onNotify('err', 'Hãy chọn ít nhất 1 bộ Atlas để xuất');
      return;
    }
    setBusy(true);
    try {
      const floor = sanitizeSlug(floorSlug, 'floor1');
      const set = sanitizeSlug(setName, 'f1_slums');
      const terrainSlug = sanitizeSlug(terrainName, 'oil_trench');
      const room = sanitizeSlug(roomName, 'room1');
      const entries: MapExportEntry[] = [];

      const pushCanvasWithNormal = (canvas: HTMLCanvasElement, relBase: string) => {
        entries.push({
          relativePath: `${relBase}.png`,
          data: base64ToUint8Array(canvas.toDataURL('image/png')),
        });
        if (normalEnabled) {
          const norm = generateSobelNormalMap(canvas, normalStrength, normalBlur);
          entries.push({
            relativePath: `${relBase}_n.png`,
            data: base64ToUint8Array(norm.toDataURL('image/png')),
          });
        }
      };

      if (packFloor && generatedFloorRef.current) {
        pushCanvasWithNormal(generatedFloorRef.current, `assets/maps/${floor}/tilesets/${set}_floor`);
      }
      if (packTerrain && generatedBlobRef.current) {
        pushCanvasWithNormal(
          generatedBlobRef.current,
          `assets/maps/${floor}/tilesets/${set}_terrain_${terrainSlug}`,
        );
      }
      if (packWalls && generatedWallRef.current) {
        pushCanvasWithNormal(generatedWallRef.current, `assets/maps/${floor}/tilesets/${set}_walls`);
      }

      entries.push({
        relativePath: `assets/maps/${floor}/tilesets/${set}_tileset.tres`,
        data: tresCode,
      });

      if (includeShader) {
        entries.push({
          relativePath: 'shaders/world_grunge.gdshader',
          data: shaderCode,
        });
      }

      if (includeRoomTemplate) {
        entries.push({
          relativePath: `scenes/maps/${floor}/${room}_template.tscn`,
          data: tscnCode,
        });
      }

      const res = await exportMapFilesToGodotOrZip(
        entries,
        godotDirHandle,
        `${set}_godot47_tileset.zip`,
      );
      onNotify(
        'ok',
        `Đã xuất gói Godot 4.7 → ${res.target}`,
        res.note || `${entries.length} file (TileSet .tres + Atlas + Normal Map)`,
      );
    } catch (e) {
      onNotify('err', 'Lỗi xuất gói Tileset', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
      {/* Left Column: 4 Sub-Tool Controls */}
      <div className="lg:col-span-5 space-y-3">
        <div className="studio-panel p-3">
          <div className="grid grid-cols-2 gap-1.5">
            {(
              [
                { id: 'scatter', label: '1. Cắt Sàn Scatter', icon: <Grid2x2 className="w-3.5 h-3.5" /> },
                { id: 'blob47', label: '2. Auto-Tile 47 Ô', icon: <LayoutGrid className="w-3.5 h-3.5" /> },
                { id: 'walls', label: '3. Tường 64×128', icon: <BrickWall className="w-3.5 h-3.5" /> },
                { id: 'export', label: '4. Normal & Xuất 4.7', icon: <Sparkles className="w-3.5 h-3.5" /> },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTool(t.id)}
                className={`${tool === t.id ? 'studio-btn-primary' : 'studio-btn-secondary'} px-2.5 py-2 text-[11px] flex items-center justify-center gap-1.5`}
              >
                {t.icon} {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Shared Floor Color Lock */}
        <div className="studio-panel p-4 space-y-2">
          <label className="studio-label block">Đồng bộ màu Tầng (Grimdark)</label>
          <select
            className="studio-input w-full px-2.5 py-2 text-xs"
            value={colorPreset}
            onChange={(e) => setColorPreset(e.target.value as MapColorPreset)}
          >
            {(Object.keys(MAP_COLOR_PRESET_LABELS) as MapColorPreset[]).map((k) => (
              <option key={k} value={k}>
                {MAP_COLOR_PRESET_LABELS[k]}
              </option>
            ))}
          </select>
        </div>

        {/* TOOL 1: Ground Scatter Slicer */}
        {tool === 'scatter' && (
          <div className="studio-panel p-4 space-y-3">
            <h3 className="text-xs font-bold">1. Cắt Sàn Chống Lặp (64×64px)</h3>
            <label className="studio-btn-secondary w-full py-2 text-xs flex items-center justify-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> Nạp ảnh Base Ground Seamless
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const img = await dataUrlToImage(await readFileAsDataUrl(f));
                  setFloorSrcImg(img);
                  onNotify('ok', `Đã nạp sàn ${img.naturalWidth}×${img.naturalHeight}px`);
                  e.target.value = '';
                }}
              />
            </label>
            <div className="space-y-1 text-[11px] studio-muted">
              <div className="flex justify-between">
                <span>Tỷ lệ ảnh nguồn (Source Scale)</span>
                <span className="font-mono">{Math.round(sourceScale * 100)}%</span>
              </div>
              <input
                type="range"
                min={0.25}
                max={2.0}
                step={0.05}
                value={sourceScale}
                onChange={(e) => setSourceScale(Number(e.target.value))}
                className="w-full studio-range"
              />
            </div>
            <label className="flex items-center justify-between text-xs cursor-pointer">
              <span className="flex items-center gap-1.5">
                <User className="w-3.5 h-3.5 studio-accent-text" /> Hiện thước 64px &amp; Bóng Nhân Vật
              </span>
              <input type="checkbox" checked={showScaleGuide} onChange={(e) => setShowScaleGuide(e.target.checked)} />
            </label>
            <p className="text-[11px] studio-muted studio-card-soft p-2.5 leading-snug">
              Chuẩn Map 0: mỗi ô <strong>64px</strong> chứa khoảng <strong>2 hàng gạch</strong> để Godot luôn giữ <code>Scale = (1, 1)</code>.
            </p>
            <div className="flex gap-2">
              {([4, 8] as const).map((dim) => (
                <button
                  key={dim}
                  type="button"
                  onClick={() => setGridDim(dim)}
                  className={`${gridDim === dim ? 'studio-btn-primary' : 'studio-btn-secondary'} flex-1 py-1.5 text-[11px]`}
                >
                  {dim}×{dim} ({dim * dim} ô · {dim * 64}px)
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={variationEnabled} onChange={(e) => setVariationEnabled(e.target.checked)} />
              Tự biến thiên nhẹ sáng/tối (±6%) &amp; rêu bụi
            </label>
          </div>
        )}

        {/* TOOL 2: Blob 47 Terrain Generator */}
        {tool === 'blob47' && (
          <div className="studio-panel p-4 space-y-3">
            <h3 className="text-xs font-bold">2. Sinh Auto-Tile 47 Ô Nét Mực (8×6)</h3>
            <label className="studio-btn-secondary w-full py-2 text-xs flex items-center justify-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> Nạp ảnh vật liệu Seamless
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={async (e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  const img = await dataUrlToImage(await readFileAsDataUrl(f));
                  setTerrainSrcImg(img);
                  onNotify('ok', `Đã nạp vật liệu ${img.naturalWidth}×${img.naturalHeight}px`);
                  e.target.value = '';
                }}
              />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="studio-label block mb-1">Tên Terrain</label>
                <input
                  className="studio-input w-full px-2.5 py-1.5 text-xs font-mono"
                  value={terrainName}
                  onChange={(e) => setTerrainName(e.target.value)}
                  placeholder="oil_trench"
                />
              </div>
              <div>
                <label className="studio-label block mb-1">Vai trò (.tres)</label>
                <select
                  className="studio-input w-full px-2 py-1.5 text-xs"
                  value={terrainRole}
                  onChange={(e) => setTerrainRole(e.target.value as TerrainRole)}
                >
                  <option value="path">Đường đi / Sàn (Path)</option>
                  <option value="pit">Rãnh dầu / Vực (Pit)</option>
                  <option value="solid">Khối đặc / Tường thấp</option>
                </select>
              </div>
            </div>
            <p className="text-[10.5px] studio-muted studio-card-soft px-2.5 py-1.5">
              {terrainRole === 'path' && 'Không Physics · Không Occlusion (nhân vật đi đè lên).'}
              {terrainRole === 'pit' && 'Physics Layer 5 (collision_layer=16) · Tắt Occlusion (đèn pin chiếu xuyên).'}
              {terrainRole === 'solid' && 'Bật cả Physics Layer 5 lẫn Occlusion Layer 0.'}
            </p>
            <div className="space-y-1.5 text-[11px] studio-muted">
              <div className="flex justify-between"><span>Độ thô mép (Edge Roughness)</span><span className="font-mono">{edgeRoughness}px</span></div>
              <input type="range" min={0} max={10} step={0.5} value={edgeRoughness} onChange={(e) => setEdgeRoughness(Number(e.target.value))} className="w-full studio-range" />
              <div className="flex justify-between"><span>Độ thụt lề (Inset Margin)</span><span className="font-mono">{insetMargin}px</span></div>
              <input type="range" min={2} max={12} step={1} value={insetMargin} onChange={(e) => setInsetMargin(Number(e.target.value))} className="w-full studio-range" />
              <div className="flex justify-between"><span>Viền mực đen Map 0 (#0b0b0d)</span><span className="font-mono">{inkOutlinePx}px</span></div>
              <input type="range" min={0} max={5} step={1} value={inkOutlinePx} onChange={(e) => setInkOutlinePx(Number(e.target.value))} className="w-full studio-range" />
              <div className="flex justify-between"><span>Bóng đổ mép (Rim Shadow)</span><span className="font-mono">{Math.round(rimShadow * 100)}%</span></div>
              <input type="range" min={0} max={1} step={0.05} value={rimShadow} onChange={(e) => setRimShadow(Number(e.target.value))} className="w-full studio-range" />
              <div className="flex justify-between"><span>Seed nhiễu cạnh</span><span className="font-mono">{blobSeed}</span></div>
              <input type="range" min={1} max={50} step={1} value={blobSeed} onChange={(e) => setBlobSeed(Number(e.target.value))} className="w-full studio-range" />
            </div>
          </div>
        )}

        {/* TOOL 3: Wall 64x128 Oblique Builder */}
        {tool === 'walls' && (
          <div className="studio-panel p-4 space-y-3">
            <h3 className="text-xs font-bold">3. Ghép Tường Mặt Đứng 2 Tầng (512×128px)</h3>
            <div className="flex gap-2">
              <button type="button" onClick={() => setWallMode('dual')} className={`${wallMode === 'dual' ? 'studio-btn-primary' : 'studio-btn-secondary'} flex-1 py-1.5 text-[11px]`}>
                2 ảnh riêng
              </button>
              <button type="button" onClick={() => setWallMode('split')} className={`${wallMode === 'split' ? 'studio-btn-primary' : 'studio-btn-secondary'} flex-1 py-1.5 text-[11px]`}>
                1 ảnh gộp (cắt ngang)
              </button>
            </div>
            {wallMode === 'dual' ? (
              <div className="grid grid-cols-2 gap-2">
                <label className="studio-btn-secondary py-2 px-2 text-[11px] flex items-center justify-center gap-1 cursor-pointer text-center">
                  <Upload className="w-3.5 h-3.5 shrink-0" /> Nắp Tường (64px)
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setWallTopImg(await dataUrlToImage(await readFileAsDataUrl(f)));
                      e.target.value = '';
                    }}
                  />
                </label>
                <label className="studio-btn-secondary py-2 px-2 text-[11px] flex items-center justify-center gap-1 cursor-pointer text-center">
                  <Upload className="w-3.5 h-3.5 shrink-0" /> Mặt Đứng (64px)
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setWallFrontImg(await dataUrlToImage(await readFileAsDataUrl(f)));
                      e.target.value = '';
                    }}
                  />
                </label>
              </div>
            ) : (
              <div className="space-y-2">
                <label className="studio-btn-secondary w-full py-2 text-xs flex items-center justify-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" /> Nạp ảnh Tường gộp
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setWallCombinedImg(await dataUrlToImage(await readFileAsDataUrl(f)));
                      e.target.value = '';
                    }}
                  />
                </label>
                <div className="space-y-1 text-[11px] studio-muted">
                  <div className="flex justify-between"><span>Đường cắt ngang (Nắp / Mặt)</span><span className="font-mono">{Math.round(wallSplitRatio * 100)}%</span></div>
                  <input type="range" min={0.2} max={0.8} step={0.02} value={wallSplitRatio} onChange={(e) => setWallSplitRatio(Number(e.target.value))} className="w-full studio-range" />
                </div>
                {wallCombinedImg && (
                  <canvas ref={wallSplitCanvasRef} className="max-w-full rounded border border-white/15" />
                )}
              </div>
            )}
            <div className="space-y-1 text-[11px] studio-muted">
              <div className="flex justify-between"><span>Viền mực đen tường</span><span className="font-mono">{wallInkPx}px</span></div>
              <input type="range" min={0} max={5} step={1} value={wallInkPx} onChange={(e) => setWallInkPx(Number(e.target.value))} className="w-full studio-range" />
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={showWallOverlay} onChange={(e) => setShowWallOverlay(e.target.checked)} />
              Hiện khung Physics (-32..+10) &amp; y_sort_origin
            </label>
          </div>
        )}

        {/* TOOL 4: Normal Map & Godot 4.7 Export */}
        {tool === 'export' && (
          <div className="studio-panel p-4 space-y-3">
            <h3 className="text-xs font-bold">4. Normal Map &amp; Xuất Godot 4.7</h3>
            <label className="flex items-center justify-between text-xs cursor-pointer">
              <span>Tự tạo Normal Map (*_n.png)</span>
              <input type="checkbox" checked={normalEnabled} onChange={(e) => setNormalEnabled(e.target.checked)} />
            </label>
            {normalEnabled && (
              <div className="space-y-1 text-[11px] studio-muted">
                <div className="flex justify-between"><span>Độ nổi Sobel (Strength)</span><span className="font-mono">{normalStrength.toFixed(1)}</span></div>
                <input type="range" min={0.5} max={2.5} step={0.1} value={normalStrength} onChange={(e) => setNormalStrength(Number(e.target.value))} className="w-full studio-range" />
                <div className="flex justify-between"><span>Làm mịn (Blur)</span><span className="font-mono">{normalBlur}px</span></div>
                <input type="range" min={0} max={3} step={1} value={normalBlur} onChange={(e) => setNormalBlur(Number(e.target.value))} className="w-full studio-range" />
              </div>
            )}
            <div className="grid grid-cols-3 gap-2 text-[11px]">
              <div>
                <label className="studio-label block mb-1">Tầng</label>
                <input className="studio-input w-full px-2 py-1 font-mono" value={floorSlug} onChange={(e) => setFloorSlug(e.target.value)} />
              </div>
              <div>
                <label className="studio-label block mb-1">Bộ Tileset</label>
                <input className="studio-input w-full px-2 py-1 font-mono" value={setName} onChange={(e) => setSetName(e.target.value)} />
              </div>
              <div>
                <label className="studio-label block mb-1">Phòng mẫu</label>
                <input className="studio-input w-full px-2 py-1 font-mono" value={roomName} onChange={(e) => setRoomName(e.target.value)} />
              </div>
            </div>
            <div className="flex flex-wrap gap-3 text-[11px]">
              <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={packFloor} onChange={(e) => setPackFloor(e.target.checked)} /> Floor</label>
              <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={packTerrain} onChange={(e) => setPackTerrain(e.target.checked)} /> AutoTile 47</label>
              <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={packWalls} onChange={(e) => setPackWalls(e.target.checked)} /> Walls</label>
            </div>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={includeShader} onChange={(e) => setIncludeShader(e.target.checked)} />
              Xuất kèm <code>world_grunge.gdshader</code>
            </label>
            <label className="flex items-center gap-2 text-xs cursor-pointer">
              <input type="checkbox" checked={includeRoomTemplate} onChange={(e) => setIncludeRoomTemplate(e.target.checked)} />
              Xuất kèm <code>{sanitizeSlug(roomName)}_template.tscn</code> (6 lớp)
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={handleExportPackage}
              className="studio-btn-primary w-full py-2.5 text-xs flex items-center justify-center gap-1.5"
            >
              <Download className="w-4 h-4" />
              {busy
                ? 'Đang đóng gói...'
                : godotDirHandle
                  ? 'Ghi thẳng vào Godot 4.7'
                  : 'Tải gói Godot 4.7 (.zip)'}
            </button>
            <div className="flex gap-1.5">
              {(['tres', 'shader', 'tscn'] as const).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setPreviewFile(previewFile === k ? null : k)}
                  className={`${previewFile === k ? 'studio-btn-primary' : 'studio-btn-secondary'} flex-1 py-1 text-[10.5px] flex items-center justify-center gap-1`}
                >
                  <Code2 className="w-3 h-3" /> .{k}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Right Column: Live Atlas Previews + Auto-Tile 47 Playground */}
      <div className="lg:col-span-7 space-y-4">
        {/* Atlas Preview Card */}
        <div className="studio-panel p-4 space-y-3">
          {tool === 'scatter' && (
            <>
              <div className="flex items-center justify-between text-xs font-bold">
                <span>Kiểm tra Texel Density &amp; Atlas Sàn ({gridDim * 64}×{gridDim * 64}px)</span>
                <span className="studio-badge px-2 py-0.5 text-[10px] font-mono">{gridDim * gridDim} ô 64×64</span>
              </div>
              <div className="flex flex-wrap items-start gap-4">
                <div className="space-y-1">
                  <div className="text-[10.5px] studio-muted">Đo tỷ lệ với Player Ghost (64×96px)</div>
                  <canvas ref={scaleGuideCanvasRef} className="rounded-lg border border-white/15 shadow-lg" />
                </div>
                <div className="space-y-1 flex-1 min-w-[200px]">
                  <div className="text-[10.5px] studio-muted">Atlas Scatter đầu ra</div>
                  <canvas
                    ref={floorAtlasRef}
                    className="rounded-lg border border-white/15 max-w-full max-h-[260px] w-auto h-auto shadow-lg"
                  />
                </div>
              </div>
            </>
          )}

          {tool === 'blob47' && (
            <>
              <div className="flex items-center justify-between text-xs font-bold">
                <span>Atlas Auto-Tile 47 Ô (8×6 · 512×384px, ô (7,5) trống)</span>
                <span className="studio-badge px-2 py-0.5 text-[10px] font-mono">47 tổ hợp chuẩn</span>
              </div>
              <div
                className="rounded-xl p-2 border flex justify-center overflow-auto"
                style={{
                  borderColor: 'var(--ux-border)',
                  background: 'repeating-conic-gradient(#1f1f24 0% 25%, #16161a 0% 50%) 50% / 16px 16px',
                }}
              >
                <canvas ref={blobAtlasRef} className="max-w-full h-auto rounded" />
              </div>
            </>
          )}

          {tool === 'walls' && (
            <>
              <div className="flex items-center justify-between text-xs font-bold">
                <span>Atlas Tường Mặt Đứng 2 Tầng (8×2 · 512×128px)</span>
                <span className="studio-badge px-2 py-0.5 text-[10px] font-mono">Hàng 0: Cap · Hàng 1: Face</span>
              </div>
              <div
                className="rounded-xl p-3 border flex justify-center overflow-auto"
                style={{
                  borderColor: 'var(--ux-border)',
                  background: 'repeating-conic-gradient(#1f1f24 0% 25%, #16161a 0% 50%) 50% / 16px 16px',
                }}
              >
                <canvas
                  ref={wallAtlasRef}
                  className="max-w-full w-auto h-auto rounded"
                  style={{ imageRendering: 'pixelated', minHeight: '128px' }}
                />
              </div>
              <p className="text-[11px] studio-muted">
                Xanh dương: khung va chạm (Hàng 0 = 100%, Hàng 1 = 65% trên từ -32 đến +10). Xanh lá: đường <code>y_sort_origin</code> (ô 5:0 = 28, Hàng 1 = 20).
              </p>
            </>
          )}

          {tool === 'export' && (
            <>
              <div className="text-xs font-bold">Xem trước Normal Map Sobel (*_n.png)</div>
              {normalEnabled ? (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <div className="studio-card-soft p-2 space-y-1 text-center">
                    <div className="text-[10px] studio-muted">Floor _n.png</div>
                    <canvas ref={normFloorRef} className="max-h-28 max-w-full mx-auto rounded" />
                  </div>
                  <div className="studio-card-soft p-2 space-y-1 text-center">
                    <div className="text-[10px] studio-muted">AutoTile47 _n.png</div>
                    <canvas ref={normTerrainRef} className="max-h-28 max-w-full mx-auto rounded" />
                  </div>
                  <div className="studio-card-soft p-2 space-y-1 text-center">
                    <div className="text-[10px] studio-muted">Walls _n.png</div>
                    <canvas ref={normWallRef} className="max-h-28 max-w-full mx-auto rounded" />
                  </div>
                </div>
              ) : (
                <p className="text-xs studio-muted">Normal Map đang tắt — chỉ xuất ảnh diffuse PNG.</p>
              )}
              {previewFile && (
                <div className="space-y-1.5 pt-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono font-bold studio-accent-text">
                      {previewFile === 'tres'
                        ? `${sanitizeSlug(setName)}_tileset.tres`
                        : previewFile === 'shader'
                          ? 'shaders/world_grunge.gdshader'
                          : `${sanitizeSlug(roomName)}_template.tscn`}
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        const text =
                          previewFile === 'tres' ? tresCode : previewFile === 'shader' ? shaderCode : tscnCode;
                        await navigator.clipboard.writeText(text);
                        setCopiedCode(true);
                        window.setTimeout(() => setCopiedCode(false), 1400);
                      }}
                      className="studio-btn-secondary px-2 py-1 text-[10.5px] flex items-center gap-1"
                    >
                      {copiedCode ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      {copiedCode ? 'Đã copy' : 'Copy'}
                    </button>
                  </div>
                  <textarea
                    readOnly
                    rows={10}
                    value={
                      previewFile === 'tres' ? tresCode : previewFile === 'shader' ? shaderCode : tscnCode
                    }
                    className="studio-input w-full p-2 text-[10.5px] font-mono"
                  />
                </div>
              )}
            </>
          )}
        </div>

        {/* Live 10x8 Auto-Tile Playground */}
        <div className="studio-panel p-4 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-xs font-bold">Khung Test Vẽ Thử Live (10×8 · Auto-Tile 47 Ô)</h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFlashlightOn((v) => !v)}
                className={`${flashlightOn ? 'studio-btn-primary' : 'studio-btn-secondary'} px-2.5 py-1 text-[11px] flex items-center gap-1`}
              >
                <Flashlight className="w-3.5 h-3.5" /> {flashlightOn ? 'Tắt Đèn [F]' : 'Đèn Pin [F]'}
              </button>
              <button
                type="button"
                onClick={() => setPgGrid(makeSamplePlayground())}
                className="studio-btn-secondary px-2 py-1 text-[11px]"
              >
                Mẫu thử
              </button>
              <button
                type="button"
                onClick={() => setPgGrid(new Uint8Array(PG_COLS * PG_ROWS))}
                className="studio-btn-secondary px-2 py-1 text-[11px] flex items-center gap-1"
              >
                <Eraser className="w-3 h-3" /> Xóa
              </button>
            </div>
          </div>
          <div className="rounded-xl overflow-hidden border border-white/10 bg-[#111113] flex justify-center">
            <canvas
              ref={playgroundCanvasRef}
              onPointerDown={(e) => {
                if (flashlightOn) return;
                const val = e.button === 2 ? 0 : 1;
                pgPaintRef.current = { active: true, val };
                e.currentTarget.setPointerCapture(e.pointerId);
                paintPlaygroundCell(e, val);
              }}
              onPointerMove={(e) => {
                if (flashlightOn) {
                  const c = playgroundCanvasRef.current!;
                  const r = c.getBoundingClientRect();
                  pgLightRef.current = {
                    x: ((e.clientX - r.left) / r.width) * c.width,
                    y: ((e.clientY - r.top) / r.height) * c.height,
                  };
                  renderPlayground();
                  return;
                }
                if (pgPaintRef.current.active) paintPlaygroundCell(e, pgPaintRef.current.val);
              }}
              onPointerUp={() => {
                pgPaintRef.current.active = false;
              }}
              onContextMenu={(e) => e.preventDefault()}
              style={{
                cursor: flashlightOn ? 'none' : 'crosshair',
                touchAction: 'none',
              }}
              className="max-w-full h-auto"
            />
          </div>
          <p className="text-[11px] studio-muted">
            <strong>Chuột trái</strong> để vẽ terrain · <strong>Chuột phải</strong> để tẩy · Nhấn <strong>F</strong> để thử ánh sáng đèn dầu chiếu lên Normal Map.
          </p>
        </div>
      </div>
    </div>
  );
}
