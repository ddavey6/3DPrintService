import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  DEFAULT_BUSINESS_SETTINGS,
  DEFAULT_PRICING_RULES,
  DEFAULT_PRINTERS,
  toPublicBusinessSettings,
} from '@cv3dp/core';
import { api, type PublicConfigResponse } from '../api/client.ts';

const FALLBACK_CONFIG: PublicConfigResponse = {
  business: toPublicBusinessSettings(DEFAULT_BUSINESS_SETTINGS),
  pricing: {
    versionNumber: 1,
    rules: DEFAULT_PRICING_RULES,
  },
  printers: DEFAULT_PRINTERS.map((p) => ({
    code: p.code,
    name: p.name,
    model: p.model,
    buildVolumeSingle: { x: p.buildVolumeSingleX, y: p.buildVolumeSingleY, z: p.buildVolumeSingleZ },
    buildVolumeDual:
      p.buildVolumeDualX !== null && p.buildVolumeDualY !== null && p.buildVolumeDualZ !== null
        ? { x: p.buildVolumeDualX, y: p.buildVolumeDualY, z: p.buildVolumeDualZ }
        : null,
    isEnclosed: p.isEnclosed,
    maxNozzleTempC: p.maxNozzleTempC,
    maxChamberTempC: p.maxChamberTempC,
    amsModel: p.amsModel,
    supportedMaterials: p.supportedMaterials,
    notes: p.notes,
  })),
  features: {
    directFileUploadsEnabled: false,
    liveSpoolInventoryEnabled: false,
    turnstileEnabled: false,
    turnstileSiteKey: '',
  },
};

interface ConfigContextValue {
  config: PublicConfigResponse;
  loading: boolean;
  retrying: boolean;
  isLive: boolean;
  error: string | null;
  refreshConfig: () => Promise<void>;
}

const ConfigContext = createContext<ConfigContextValue>({
  config: FALLBACK_CONFIG,
  loading: true,
  retrying: false,
  isLive: false,
  error: null,
  refreshConfig: async () => {},
});

export function ConfigProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<PublicConfigResponse>(FALLBACK_CONFIG);
  const [loading, setLoading] = useState(true);
  const [retrying, setRetrying] = useState(false);
  const [isLive, setIsLive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshConfig = useCallback(async () => {
    setRetrying((prev) => (!loading ? true : prev));
    try {
      const next = await api.getPublicConfig();
      setConfig(next);
      setIsLive(true);
      setError(null);
      document.title = `${next.business.businessName} — Custom 3D Printing in Courtenay, BC`;
    } catch (err) {
      setIsLive(false);
      setError(err instanceof Error ? err.message : 'Unable to load store configuration.');
    } finally {
      setLoading(false);
      setRetrying(false);
    }
  }, [loading]);

  useEffect(() => {
    void refreshConfig();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <ConfigContext.Provider value={{ config, loading, retrying, isLive, error, refreshConfig }}>
      {children}
    </ConfigContext.Provider>
  );
}

export function usePublicConfig() {
  return useContext(ConfigContext);
}
