import { useEffect, useRef, useState } from 'react';
import { Map, Scissors, Layers, Grid2x2 } from 'lucide-react';
import { GodotDirHandle } from '../../utils/godotFs';
import {
  createDefaultRigProp,
  dataUrlToImage,
  RigPropItem,
} from '../../utils/mapStudioEngine';
import { LucianPillTabs } from '../lucian/LucianPillTabs';
import type { ToastKind } from '../lucian/LucianToastStack';
import TilesetStudioSubTab from './TilesetStudioSubTab';
import MapSketchSubTab from './MapSketchSubTab';
import MapPropSlicerSubTab from './MapPropSlicerSubTab';
import MapPropRigSubTab from './MapPropRigSubTab';

type MapSubTabId = 'tileset' | 'sketch' | 'slicer' | 'rig';

interface Props {
  godotDirHandle: GodotDirHandle | null;
  incomingRigProp: { dataUrl: string; name: string; ts: number } | null;
  incomingDropImage: { dataUrl: string; name: string; ts: number } | null;
  onNotify: (kind: ToastKind, title: string, subtitle?: string) => void;
}

export default function MapStudioTab({
  godotDirHandle,
  incomingRigProp,
  incomingDropImage,
  onNotify,
}: Props) {
  const [subTab, setSubTab] = useState<MapSubTabId>('tileset');
  const [propQueue, setPropQueue] = useState<RigPropItem[]>([]);
  const [selectedPropId, setSelectedPropId] = useState<string | null>(null);

  const [tilesetIncoming, setTilesetIncoming] = useState<{ dataUrl: string; name: string; ts: number } | null>(null);
  const [sketchIncoming, setSketchIncoming] = useState<{ dataUrl: string; name: string; ts: number } | null>(null);
  const [slicerIncoming, setSlicerIncoming] = useState<{ dataUrl: string; name: string; ts: number } | null>(null);

  const lastRigTsRef = useRef(0);
  const lastDropTsRef = useRef(0);

  // Receive cleaned PNG pushed from CleanCutoutTab ("Gửi sang Map Studio (Rig Prop)")
  useEffect(() => {
    if (!incomingRigProp || incomingRigProp.ts === lastRigTsRef.current) return;
    lastRigTsRef.current = incomingRigProp.ts;
    dataUrlToImage(incomingRigProp.dataUrl)
      .then((img) => {
        const item = createDefaultRigProp(
          incomingRigProp.name,
          incomingRigProp.dataUrl,
          img.naturalWidth,
          img.naturalHeight,
        );
        setPropQueue((prev) => [...prev, item]);
        setSelectedPropId(item.id);
        setSubTab('rig');
        onNotify('ok', `Đã thêm "${item.name}" vào Rig Prop`, 'Sẵn sàng đặt Y-Sort, bóng & Normal Map.');
      })
      .catch((e) => onNotify('err', 'Không nạp được ảnh sang Rig Prop', e instanceof Error ? e.message : String(e)));
  }, [incomingRigProp, onNotify]);

  // Route global Drag-Drop / Ctrl+V images to the currently active sub-tab
  useEffect(() => {
    if (!incomingDropImage || incomingDropImage.ts === lastDropTsRef.current) return;
    lastDropTsRef.current = incomingDropImage.ts;
    if (subTab === 'tileset') {
      setTilesetIncoming(incomingDropImage);
    } else if (subTab === 'sketch') {
      setSketchIncoming(incomingDropImage);
    } else if (subTab === 'slicer') {
      setSlicerIncoming(incomingDropImage);
    } else {
      dataUrlToImage(incomingDropImage.dataUrl)
        .then((img) => {
          const item = createDefaultRigProp(
            incomingDropImage.name.replace(/\.[^.]+$/, ''),
            incomingDropImage.dataUrl,
            img.naturalWidth,
            img.naturalHeight,
          );
          setPropQueue((prev) => [...prev, item]);
          setSelectedPropId(item.id);
          onNotify('ok', `Đã nạp "${item.name}" vào hàng đợi Rig Prop`);
        })
        .catch(() => onNotify('err', 'Không giải mã được ảnh vừa thả'));
    }
  }, [incomingDropImage, onNotify, subTab]);

  const handleAddProps = (items: RigPropItem[]) => {
    setPropQueue((prev) => [...prev, ...items]);
    if (items.length > 0) setSelectedPropId(items[0].id);
  };

  const handleUpdateProp = (id: string, patch: Partial<RigPropItem>) => {
    setPropQueue((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  const handleRemoveProp = (id: string) => {
    setPropQueue((prev) => {
      const next = prev.filter((p) => p.id !== id);
      if (selectedPropId === id) {
        setSelectedPropId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  return (
    <div className="space-y-4">
      <div className="max-w-5xl">
        <LucianPillTabs
          compact
          ariaLabel="Chuyển công cụ Map Studio"
          activeId={subTab}
          onChange={(id) => setSubTab(id as MapSubTabId)}
          items={[
            { id: 'tileset', label: 'Tileset Studio (Godot 4.7)', icon: <Grid2x2 className="w-3.5 h-3.5" aria-hidden={true} /> },
            { id: 'sketch', label: '1. Phác Thảo Map (Bước 2)', icon: <Map className="w-3.5 h-3.5" aria-hidden={true} /> },
            { id: 'slicer', label: '2. Cắt Prop Sheet (Tự Động)', icon: <Scissors className="w-3.5 h-3.5" aria-hidden={true} /> },
            { id: 'rig', label: `3. Rig Prop & Xuất Godot (${propQueue.length})`, icon: <Layers className="w-3.5 h-3.5" aria-hidden={true} /> },
          ]}
        />
      </div>

      {subTab === 'tileset' && (
        <TilesetStudioSubTab
          godotDirHandle={godotDirHandle}
          incomingImage={tilesetIncoming}
          onNotify={onNotify}
        />
      )}

      {subTab === 'sketch' && (
        <MapSketchSubTab
          godotDirHandle={godotDirHandle}
          incomingImage={sketchIncoming}
          onNotify={onNotify}
        />
      )}

      {subTab === 'slicer' && (
        <MapPropSlicerSubTab
          incomingImage={slicerIncoming}
          onSendPropsToRig={(items) => {
            handleAddProps(items);
            setSubTab('rig');
            onNotify('ok', `Đã chuyển ${items.length} Prop sang bước Rig Prop`);
          }}
          onNotify={onNotify}
        />
      )}

      {subTab === 'rig' && (
        <MapPropRigSubTab
          propQueue={propQueue}
          selectedPropId={selectedPropId}
          godotDirHandle={godotDirHandle}
          onSelectProp={setSelectedPropId}
          onUpdateProp={handleUpdateProp}
          onAddProps={handleAddProps}
          onRemoveProp={handleRemoveProp}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
