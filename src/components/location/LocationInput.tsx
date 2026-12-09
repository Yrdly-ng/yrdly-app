
"use client";

import { useEffect, useState, useRef } from 'react';
import { useFormContext, Controller } from 'react-hook-form';
import { Input } from '@/components/ui/input';
import { usePlaces } from '@/hooks/use-places-autocomplete';
import { Skeleton } from '../ui/skeleton';
// Removed Firebase import - using custom location types

import { reverseGeocode } from '@/lib/location/geocoding-service';
import { buildAreaLocation, getLgaOptions, getStateOptions } from '@/lib/location/area-fallback';

export interface GeoPoint {
  latitude: number;
  longitude: number;
}

export interface LocationValue {
  address: string;
  geopoint?: GeoPoint;
  state?: string;
  lga?: string;
  ward?: string;
}

export interface StructuredLocation {
  address: string;
  lat?: number;
  lng?: number;
  ward?: string;
  lga?: string;
  state?: string;
}

interface LocationInputProps {
  name?: string;
  control?: any;
  defaultValue?: LocationValue;
  value?: string;
  onChange?: (value: string) => void;
  onLocationSelect?: (location: StructuredLocation) => void;
  placeholder?: string;
}

export function LocationInput({
  name = "location",
  control,
  defaultValue,
  value: externalValue,
  onChange: externalOnChange,
  onLocationSelect,
  placeholder = "Enter a location",
}: LocationInputProps) {
  const formContext = useFormContext();
  const {
    ready,
    value,
    placePredictions,
    isPlacePredictionsLoading,
    getPlacePredictions,
    getPlaceDetails,
    clearSuggestions,
  } = usePlaces();
  
  const [showSuggestions, setShowSuggestions] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  // If the map service never loads (blocked, offline, key problem) the address
  // must still be enterable, or every form that requires one is stuck.
  const [gaveUpWaiting, setGaveUpWaiting] = useState(false);
  const [typedAddress, setTypedAddress] = useState(defaultValue?.address ?? '');
  const [areaState, setAreaState] = useState(defaultValue?.state ?? '');
  const [areaLga, setAreaLga] = useState(defaultValue?.lga ?? '');

  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setGaveUpWaiting(true), 3000);
    return () => clearTimeout(timer);
  }, [ready]);

  useEffect(() => {
    // Set initial value from form default
    if (defaultValue?.address) {
      getPlacePredictions(defaultValue.address);
    }
  }, [defaultValue, getPlacePredictions]);

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setShowSuggestions(false);
        clearSuggestions();
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [containerRef, clearSuggestions]);

  const handleSelect = async (prediction: { description: string; place_id: string }) => {
    getPlacePredictions(prediction.description);
    setShowSuggestions(false);
    clearSuggestions();

    const details = await getPlaceDetails(prediction.place_id);
    
    // Resolve lat/lng to canonical Nigerian State/LGA/Ward if available
    let resolvedState = details.state;
    let resolvedLga = details.lga;
    let resolvedWard = details.ward;

    if (details.geopoint?.latitude && details.geopoint?.longitude) {
      try {
        const matched = await reverseGeocode(details.geopoint.latitude, details.geopoint.longitude);
        if (matched && !('status' in matched)) {
          resolvedState = matched.state || resolvedState;
          resolvedLga = matched.lga || resolvedLga;
          resolvedWard = matched.ward || resolvedWard;
        }
      } catch {
        // Fallback to Google details if geocoding fails
      }
    }

    const fullDetails = {
      ...details,
      state: resolvedState,
      lga: resolvedLga,
      ward: resolvedWard,
    };

    if (externalOnChange) {
      externalOnChange(details.address);
    }

    if (formContext?.setValue && name) {
      formContext.setValue(name, fullDetails, { shouldValidate: true, shouldDirty: true });
    }

    if (onLocationSelect) {
      onLocationSelect({
        address: details.address,
        lat: details.geopoint?.latitude,
        lng: details.geopoint?.longitude,
        state: resolvedState,
        lga: resolvedLga,
        ward: resolvedWard,
      });
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const newAddress = e.target.value;
    getPlacePredictions(newAddress);
    if (externalOnChange) {
      externalOnChange(newAddress);
    }
    if (formContext?.setValue && name) {
      formContext.setValue(name, { address: newAddress }, { shouldValidate: true, shouldDirty: true });
    }
    setShowSuggestions(true);
  };
  
  if (!ready && !gaveUpWaiting) {
    return <Skeleton className="h-10 w-full" />;
  }

  if (!ready) {
    const publish = (address: string, state: string, lga: string) => {
      const location = buildAreaLocation(address, state, lga);
      externalOnChange?.(location.address);
      onLocationSelect?.(location);
      if (formContext?.setValue && name) {
        formContext.setValue(name, location, { shouldValidate: true, shouldDirty: true });
      }
    };
    const handleTyped = (e: React.ChangeEvent<HTMLInputElement>) => {
      setTypedAddress(e.target.value);
      publish(e.target.value, areaState, areaLga);
    };
    const handleState = (e: React.ChangeEvent<HTMLSelectElement>) => {
      setAreaState(e.target.value);
      setAreaLga('');
      publish(typedAddress, e.target.value, '');
    };
    const handleLga = (e: React.ChangeEvent<HTMLSelectElement>) => {
      setAreaLga(e.target.value);
      publish(typedAddress, areaState, e.target.value);
    };
    const selectClass =
      'h-10 w-full rounded-md border border-input bg-background px-3 text-sm focus:outline-none focus:ring-2 focus:ring-ring';
    return (
      <div className="space-y-2">
        <Input
          placeholder={placeholder}
          value={externalValue !== undefined ? externalValue : typedAddress}
          onChange={handleTyped}
          autoComplete="off"
        />
        <p className="text-xs text-muted-foreground">
          Address search is unavailable right now. Choose your area instead; no exact map point is
          saved.
        </p>
        <div className="grid grid-cols-2 gap-2">
          <select
            aria-label="State"
            className={selectClass}
            value={areaState}
            onChange={handleState}
          >
            <option value="">State</option>
            {getStateOptions().map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
          <select
            aria-label="Local government area"
            className={selectClass}
            value={areaLga}
            onChange={handleLga}
            disabled={!areaState}
          >
            <option value="">LGA</option>
            {getLgaOptions(areaState).map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </div>
      </div>
    );
  }

  const displayValue = externalValue !== undefined ? externalValue : value;

  return (
    <div className="relative" ref={containerRef}>
      {control ? (
        <Controller
          name={name}
          control={control}
          defaultValue={defaultValue}
          render={({ field }) => (
            <Input
              {...field}
              placeholder={placeholder}
              value={displayValue}
              onChange={handleInputChange}
              onFocus={() => setShowSuggestions(placePredictions.length > 0)}
              disabled={!ready}
              autoComplete="off"
            />
          )}
        />
      ) : (
        <Input
          placeholder={placeholder}
          value={displayValue}
          onChange={handleInputChange}
          onFocus={() => setShowSuggestions(placePredictions.length > 0)}
          disabled={!ready}
          autoComplete="off"
        />
      )}
      {showSuggestions && displayValue && displayValue.trim().length > 0 && (
        <div className="absolute z-50 w-full mt-1 bg-background border border-border rounded-xl shadow-xl overflow-hidden max-h-60 overflow-y-auto">
          {isPlacePredictionsLoading ? (
            <div className="p-3 space-y-2">
              <Skeleton className="h-4 w-full rounded" />
              <Skeleton className="h-4 w-3/4 rounded" />
            </div>
          ) : placePredictions && placePredictions.length > 0 ? (
            <ul className="py-1">
              {placePredictions.map((prediction) => (
                <li
                  key={prediction.place_id}
                  onClick={() => handleSelect(prediction)}
                  className="px-3.5 py-2.5 cursor-pointer hover:bg-accent/80 transition-colors text-xs font-sans text-foreground flex items-center gap-2 border-b border-border/30 last:border-0"
                >
                  <span className="w-6 h-6 rounded-full bg-primary/10 text-primary flex items-center justify-center flex-shrink-0">
                    📍
                  </span>
                  <span className="truncate">{prediction.description}</span>
                </li>
              ))}
            </ul>
          ) : (
            <div className="p-3 text-xs text-muted-foreground font-sans text-center">
              Use custom address: <strong className="text-foreground font-semibold">&quot;{displayValue}&quot;</strong>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
