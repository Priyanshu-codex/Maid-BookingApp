import {
  collection,
  doc,
  setDoc,
  getDocs,
  updateDoc,
  deleteDoc,
  onSnapshot,
  query,
  where,
  orderBy,
} from 'firebase/firestore';
import { db, isFirebaseConfigured } from '../firebase/config';
import { CityConfig, LocalityConfig } from '../types';
import { SUPPORTED_CITIES, SUPPORTED_AREAS } from '../mockData';
import { apiJson, createSubscription, emitTopic } from '../realtime-bus';

const CITIES_COL = 'locations_cities';
const LOCALITIES_COL = 'locations_localities';

async function seedDefaultLocationsIfNeeded() {
  if (!isFirebaseConfigured) return;
  try {
    const citySnap = await getDocs(collection(db, CITIES_COL));
    if (citySnap.empty) {
      for (const cityName of SUPPORTED_CITIES) {
        const cityId = `city-${cityName.toLowerCase().replace(/\s+/g, '-')}`;
        await setDoc(doc(db, CITIES_COL, cityId), {
          id: cityId,
          name: cityName,
          state: 'Chhattisgarh',
          isOperational: true,
          createdAt: new Date().toISOString(),
        });

        const defaultAreas = SUPPORTED_AREAS[cityName] || [];
        for (const areaName of defaultAreas) {
          const locId = `loc-${cityName.toLowerCase()}-${areaName.toLowerCase().replace(/\s+/g, '-')}`;
          await setDoc(doc(db, LOCALITIES_COL, locId), {
            id: locId,
            cityName,
            name: areaName,
            isOperational: true,
            isCustomLocality: false,
            status: 'approved',
            createdAt: new Date().toISOString(),
          });
        }
      }
    }
  } catch {
    // Skip if permission denied
  }
}

export function subscribeToAllCities(callback: (cities: CityConfig[]) => void) {
  if (!isFirebaseConfigured) {
    return createSubscription(
      'locations',
      async () => {
        try {
          const res = await apiJson<{ cities: CityConfig[] }>('/api/locations', { cache: 'no-store' });
          callback(res.cities);
        } catch {
          callback([]);
        }
      },
      10000
    );
  }

  seedDefaultLocationsIfNeeded().catch(() => {});
  const q = query(collection(db, CITIES_COL), orderBy('name', 'asc'));
  return onSnapshot(
    q,
    (snapshot) => {
      if (snapshot.empty) {
        callback([]);
        return;
      }
      callback(snapshot.docs.map((d) => d.data() as CityConfig));
    },
    () => callback([])
  );
}

export function subscribeToOperationalCities(callback: (cities: CityConfig[]) => void) {
  if (!isFirebaseConfigured) {
    return createSubscription(
      'locations',
      async () => {
        try {
          const res = await apiJson<{ cities: CityConfig[] }>('/api/locations?operationalOnly=1', {
            cache: 'no-store',
          });
          callback(res.cities);
        } catch {
          callback([]);
        }
      },
      10000
    );
  }

  seedDefaultLocationsIfNeeded().catch(() => {});
  const q = query(collection(db, CITIES_COL), where('isOperational', '==', true));
  return onSnapshot(
    q,
    (snapshot) => {
      const cities = snapshot.docs
        .map((d) => d.data() as CityConfig)
        .sort((a, b) => a.name.localeCompare(b.name));
      callback(cities);
    },
    () => callback([])
  );
}

export async function addCity(
  cityName: string,
  state = 'Chhattisgarh',
  isOperational = true
): Promise<{ success: boolean; id?: string; error?: string }> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ success: boolean; id?: string; error?: string }>(
        '/api/locations/cities',
        {
          method: 'POST',
          body: JSON.stringify({ name: cityName, state, isOperational }),
        }
      );
      emitTopic('locations');
      return res;
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : 'Failed to add city.' };
    }
  }

  try {
    const trimmedName = cityName.trim();
    if (!trimmedName) return { success: false, error: 'City name is required.' };
    const existing = await getDocs(query(collection(db, CITIES_COL)));
    const isDuplicate = existing.docs.some(
      (d) => (d.data() as CityConfig).name.toLowerCase() === trimmedName.toLowerCase()
    );
    if (isDuplicate) return { success: false, error: `City "${trimmedName}" already exists.` };

    const cityId = `city-${Date.now()}`;
    const newCity: CityConfig = {
      id: cityId,
      name: trimmedName,
      state: state.trim() || 'Chhattisgarh',
      isOperational,
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(db, CITIES_COL, cityId), newCity);
    return { success: true, id: cityId };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to add city.' };
  }
}

export async function updateCity(
  cityId: string,
  partial: Partial<CityConfig>
): Promise<{ success: boolean; error?: string }> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ success: boolean; error?: string }>(
        `/api/locations/cities/${encodeURIComponent(cityId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(partial),
        }
      );
      emitTopic('locations');
      return res;
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : 'Failed to update city.' };
    }
  }

  try {
    await updateDoc(doc(db, CITIES_COL, cityId), { ...partial, updatedAt: new Date().toISOString() });
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to update city.' };
  }
}

export async function toggleCityOperational(
  cityId: string,
  isOperational: boolean
): Promise<{ success: boolean; error?: string }> {
  return updateCity(cityId, { isOperational });
}

export async function deleteCity(cityId: string): Promise<{ success: boolean; error?: string }> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ success: boolean; error?: string }>(
        `/api/locations/cities/${encodeURIComponent(cityId)}`,
        { method: 'DELETE' }
      );
      emitTopic('locations');
      return res;
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : 'Failed to delete city.' };
    }
  }

  try {
    await deleteDoc(doc(db, CITIES_COL, cityId));
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to delete city.' };
  }
}

export function subscribeToAllLocalities(callback: (localities: LocalityConfig[]) => void) {
  if (!isFirebaseConfigured) {
    return createSubscription(
      'locations',
      async () => {
        try {
          const res = await apiJson<{ localities: LocalityConfig[] }>('/api/locations', {
            cache: 'no-store',
          });
          callback(res.localities);
        } catch {
          callback([]);
        }
      },
      10000
    );
  }

  seedDefaultLocationsIfNeeded().catch(() => {});
  const q = query(collection(db, LOCALITIES_COL), orderBy('name', 'asc'));
  return onSnapshot(
    q,
    (snapshot) => callback(snapshot.docs.map((d) => d.data() as LocalityConfig)),
    () => callback([])
  );
}

export function subscribeToCityLocalities(
  cityName: string,
  callback: (localities: LocalityConfig[]) => void
) {
  if (!isFirebaseConfigured) {
    return createSubscription(
      'locations',
      async () => {
        try {
          const res = await apiJson<{ localities: LocalityConfig[] }>(
            `/api/locations?city=${encodeURIComponent(cityName)}`,
            { cache: 'no-store' }
          );
          callback(res.localities);
        } catch {
          callback([]);
        }
      },
      10000
    );
  }

  seedDefaultLocationsIfNeeded().catch(() => {});
  const q = query(collection(db, LOCALITIES_COL), where('cityName', '==', cityName));
  return onSnapshot(
    q,
    (snapshot) => {
      const localities = snapshot.docs
        .map((d) => d.data() as LocalityConfig)
        .sort((a, b) => a.name.localeCompare(b.name));
      callback(localities);
    },
    () => callback([])
  );
}

export function subscribeToOperationalLocalities(
  cityName: string,
  callback: (localities: LocalityConfig[]) => void
) {
  if (!isFirebaseConfigured) {
    return createSubscription(
      'locations',
      async () => {
        try {
          const res = await apiJson<{ localities: LocalityConfig[] }>(
            `/api/locations?operationalOnly=1&city=${encodeURIComponent(cityName)}`,
            { cache: 'no-store' }
          );
          callback(res.localities);
        } catch {
          callback([]);
        }
      },
      10000
    );
  }

  seedDefaultLocationsIfNeeded().catch(() => {});
  const q = query(
    collection(db, LOCALITIES_COL),
    where('cityName', '==', cityName),
    where('isOperational', '==', true)
  );
  return onSnapshot(
    q,
    (snapshot) => {
      const localities = snapshot.docs
        .map((d) => d.data() as LocalityConfig)
        .sort((a, b) => a.name.localeCompare(b.name));
      callback(localities);
    },
    () => callback([])
  );
}

export async function addLocality(
  cityName: string,
  localityName: string,
  isOperational = true,
  isCustomLocality = false
): Promise<{ success: boolean; id?: string; error?: string }> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ success: boolean; id?: string; error?: string }>(
        '/api/locations/localities',
        {
          method: 'POST',
          body: JSON.stringify({
            cityName,
            name: localityName,
            isOperational,
            isCustomLocality,
          }),
        }
      );
      emitTopic('locations');
      return res;
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : 'Failed to add locality.' };
    }
  }

  try {
    const trimmedCity = cityName.trim();
    const trimmedName = localityName.trim();
    if (!trimmedCity) return { success: false, error: 'City name is required.' };
    if (!trimmedName) return { success: false, error: 'Locality name is required.' };
    const existing = await getDocs(query(collection(db, LOCALITIES_COL), where('cityName', '==', trimmedCity)));
    const isDuplicate = existing.docs.some(
      (d) => (d.data() as LocalityConfig).name.toLowerCase() === trimmedName.toLowerCase()
    );
    if (isDuplicate) {
      return { success: false, error: `Locality "${trimmedName}" already exists in ${trimmedCity}.` };
    }

    const locId = `loc-${Date.now()}`;
    const newLocality: LocalityConfig = {
      id: locId,
      cityName: trimmedCity,
      name: trimmedName,
      isOperational,
      isCustomLocality,
      status: isCustomLocality ? 'pending' : 'approved',
      createdAt: new Date().toISOString(),
    };
    await setDoc(doc(db, LOCALITIES_COL, locId), newLocality);
    return { success: true, id: locId };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to add locality.' };
  }
}

export async function updateLocality(
  locId: string,
  partial: Partial<LocalityConfig>
): Promise<{ success: boolean; error?: string }> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ success: boolean; error?: string }>(
        `/api/locations/localities/${encodeURIComponent(locId)}`,
        {
          method: 'PATCH',
          body: JSON.stringify(partial),
        }
      );
      emitTopic('locations');
      return res;
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : 'Failed to update locality.' };
    }
  }

  try {
    await updateDoc(doc(db, LOCALITIES_COL, locId), { ...partial, updatedAt: new Date().toISOString() });
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to update locality.' };
  }
}

export async function toggleLocalityOperational(
  locId: string,
  isOperational: boolean
): Promise<{ success: boolean; error?: string }> {
  return updateLocality(locId, { isOperational });
}

export async function deleteLocality(locId: string): Promise<{ success: boolean; error?: string }> {
  if (!isFirebaseConfigured) {
    try {
      const res = await apiJson<{ success: boolean; error?: string }>(
        `/api/locations/localities/${encodeURIComponent(locId)}`,
        { method: 'DELETE' }
      );
      emitTopic('locations');
      return res;
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : 'Failed to delete locality.' };
    }
  }

  try {
    await deleteDoc(doc(db, LOCALITIES_COL, locId));
    return { success: true };
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : 'Failed to delete locality.' };
  }
}

export async function addCustomLocalityRequest(
  cityName: string,
  localityName: string
): Promise<{ success: boolean; error?: string }> {
  return addLocality(cityName, localityName, true, true);
}
