"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CAREER_LIBRARY_STORAGE_KEY,
  parseCareerLibraryStore,
  serializeCareerLibraryStore,
} from "@/lib/career-library/persistence";
import type {
  ArtifactReference,
  CareerLibraryItem,
  EvidenceRecord,
} from "@/lib/resume/model";

export { CAREER_LIBRARY_STORAGE_KEY } from "@/lib/career-library/persistence";

export function useCareerLibrary() {
  const [items, setItems] = useState<CareerLibraryItem[]>([]);
  const [evidenceRecords, setEvidenceRecords] = useState<EvidenceRecord[]>([]);
  const [artifactReferences, setArtifactReferences] = useState<ArtifactReference[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const [recoveryRequired, setRecoveryRequired] = useState(false);
  const [error, setError] = useState("");
  const [migrationWarnings, setMigrationWarnings] = useState<string[]>([]);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(CAREER_LIBRARY_STORAGE_KEY);
      if (saved) {
        const parsed = parseCareerLibraryStore(saved);
        setItems(parsed.store.items);
        setEvidenceRecords(parsed.store.evidenceRecords);
        setArtifactReferences(parsed.store.artifactReferences);
        setMigrationWarnings([
          ...(parsed.migrated
            ? ["Legacy Career Library data was migrated; source and verification details were retained."]
            : []),
          ...parsed.warnings,
        ]);
      }
    } catch (loadError) {
      setRecoveryRequired(true);
      setError(
        loadError instanceof Error
          ? loadError.message
          : "Career Library storage is malformed. Existing data was preserved.",
      );
    } finally {
      setIsLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!isLoaded || recoveryRequired) return;
    try {
      window.localStorage.setItem(
        CAREER_LIBRARY_STORAGE_KEY,
        serializeCareerLibraryStore({
          version: 3,
          items,
          evidenceRecords,
          artifactReferences,
        }),
      );
      if (migrationWarnings.length === 0) setError("");
    } catch (saveError) {
      setError(
        saveError instanceof Error
          ? saveError.message
          : "Career Library changes could not be saved in this browser.",
      );
    }
  }, [
    items,
    evidenceRecords,
    artifactReferences,
    isLoaded,
    recoveryRequired,
    migrationWarnings.length,
  ]);

  const updateItems = useCallback(
    (update: (current: CareerLibraryItem[]) => CareerLibraryItem[]) => {
      setItems((current) => update(current));
    },
    [],
  );

  const updateEvidenceRecords = useCallback(
    (update: (current: EvidenceRecord[]) => EvidenceRecord[]) => {
      setEvidenceRecords((current) => update(current));
    },
    [],
  );

  const updateArtifactReferences = useCallback(
    (update: (current: ArtifactReference[]) => ArtifactReference[]) => {
      setArtifactReferences((current) => update(current));
    },
    [],
  );

  const startFreshAfterRecovery = useCallback(() => {
    setItems([]);
    setEvidenceRecords([]);
    setArtifactReferences([]);
    setError("");
    setMigrationWarnings([]);
    setRecoveryRequired(false);
  }, []);

  return {
    items,
    evidenceRecords,
    artifactReferences,
    isLoaded,
    recoveryRequired,
    error,
    migrationWarnings,
    setError,
    updateItems,
    updateEvidenceRecords,
    updateArtifactReferences,
    startFreshAfterRecovery,
  };
}
