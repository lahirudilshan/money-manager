import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { Alert, Image, Pressable, View } from 'react-native';
import { Divider, GradientButton, Label, Row, Surface, Text } from '~/shared/components/ui';
import { describeModel } from '~/features/fuel/logic/modelSchedule';
import { Screen } from '~/shared/components/Screen';
import { Field, PillSelect } from '~/shared/components/forms';
import { ImageUploader } from '~/shared/components/ImageUploader';
import { DatePickerField } from '~/shared/components/DatePickerField';
import { parseOdometer } from '~/features/fuel/logic/fuelCharge';
import { fuelEntryRepo } from '~/db/repositories';
import {
  FUEL_TYPE_LABEL,
  VEHICLE_KIND_LABEL,
  type FuelType,
  type VehicleCondition,
  type VehicleKind,
} from '~/db/schema';
import { useAppActions, useAppSelector } from '~/store/useAppStore';
import { resolveImageUri } from '~/shared/lib/imageCache';
import { KIND_ICON, kindColor, nameFrom } from '~/features/fuel/components/vehicleVisual';
import { useTheme } from '~/shared/theme/ThemeProvider';

/** Manage vehicles: the existing list, and a form to add one. */
export default function VehiclesScreen() {
  const { colors, space } = useTheme();
  const router = useRouter();
  const vehicles = useAppSelector((s) => s.vehicles);
  const { addVehicle, deleteVehicle } = useAppActions();
  // Counted once per change, not one query per row on every render.
  const fillCounts = useMemo(
    () => new Map(vehicles.map((v) => [v.id, fuelEntryRepo.byVehicle(v.id).length])),
    [vehicles],
  );

  const [adding, setAdding] = useState(vehicles.length === 0);
  const [name, setName] = useState('');
  const [registration, setRegistration] = useState('');
  const [kind, setKind] = useState<VehicleKind>('car');
  const [fuelType, setFuelType] = useState<FuelType>('petrol');
  const [imageUri, setImageUri] = useState<string | null>(null);
  const [condition, setCondition] = useState<VehicleCondition>('used');
  const [odometerNow, setOdometerNow] = useState('');
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [year, setYear] = useState('');
  const [serviceKm, setServiceKm] = useState('');
  /*
   * When it was got, with the odometer on that day. Defaulted to today (so the
   * odometer is simply "now"), but a car bought last year should say so: the
   * schedule's time limits and every "km a month" estimate count from here.
   */
  const [gotOn, setGotOn] = useState(() => new Date());

  // Name can be left empty when make and model say it.
  const finalName = name.trim() || nameFrom(make, model);

  function resetForm() {
    setServiceKm('');
    setName('');
    setMake('');
    setModel('');
    setYear('');
    setOdometerNow('');
    setRegistration('');
    setImageUri(null);
    setGotOn(new Date());
    setKind('car');
    setFuelType('petrol');
    setCondition('used');
  }

  function handleSave() {
    if (!finalName) return;
    const odo = parseOdometer(odometerNow);
    addVehicle({
      name: finalName,
      registration: registration.trim() || null,
      kind,
      fuelType,
      icon: KIND_ICON[kind],
      color: kindColor(kind),
      odometerUnit: 'km',
      imageUri,
      // The maintenance schedule's baseline — see `vehicles.condition`.
      condition,
      acquiredOdometer: odo ?? (condition === 'new' ? 0 : null),
      acquiredAt: gotOn,
      // The exact model, for matching the schedule to its owner's manual.
      make: make.trim() || null,
      model: model.trim() || null,
      year: (() => {
        const y = Number.parseInt(year, 10);
        return Number.isFinite(y) && y > 1950 && y <= new Date().getFullYear() + 1 ? y : null;
      })(),
      // How often it is serviced — groups "Next services" into real visits.
      serviceIntervalKm: (() => {
        const km = Number.parseFloat(serviceKm.replace(/[,\s]/g, ''));
        return Number.isFinite(km) && km >= 500 ? km : null;
      })(),
    });
    resetForm();
    setAdding(false);
  }

  function confirmDelete(id: string, label: string) {
    Alert.alert(
      `Delete ${label}?`,
      'Its fill-ups, service visits, maintenance records and reminders go with it. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => deleteVehicle(id) },
      ],
    );
  }

  return (
    <Screen
      title="Vehicles"
      onBack={() => router.back()}
      footer={
        adding ? (
          <GradientButton label="Add vehicle" icon="checkmark" onPress={handleSave} disabled={!finalName} />
        ) : (
          <GradientButton label="Add another vehicle" icon="add" onPress={() => setAdding(true)} />
        )
      }
    >
      {vehicles.length > 0 ? (
        <View style={{ gap: space.sm }}>
          <Label>YOUR VEHICLES</Label>
          <Surface padded={false}>
            {vehicles.map((v, index) => (
              <View key={v.id}>
                {index > 0 ? <Divider style={{ marginHorizontal: space.lg }} /> : null}
                <Row gap={space.md} style={{ paddingHorizontal: space.lg, paddingVertical: space.md }}>
                  {resolveImageUri(v.imageUri) ? (
                    <Image
                      source={{ uri: resolveImageUri(v.imageUri)! }}
                      style={{ width: 36, height: 36, borderRadius: 12 }}
                    />
                  ) : (
                    <View
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: 12,
                        alignItems: 'center',
                        justifyContent: 'center',
                        backgroundColor: `${v.color}1A`,
                      }}
                    >
                      <Ionicons name={(v.icon as never) ?? 'car-outline'} size={18} color={v.color} />
                    </View>
                  )}
                  <Pressable
                    onPress={() => router.push(`/mini/fuel/vehicle-edit?vehicle=${v.id}`)}
                    accessibilityRole="button"
                    accessibilityLabel={`Edit ${v.name}`}
                    style={({ pressed }) => ({ flex: 1, opacity: pressed ? 0.7 : 1 })}
                  >
                    <Text variant="body">{v.name}</Text>
                    <Text variant="caption" tone="muted">
                      {[
                        describeModel(v) ?? v.registration,
                        FUEL_TYPE_LABEL[v.fuelType],
                        `${fillCounts.get(v.id) ?? 0} fill-up${fillCounts.get(v.id) === 1 ? '' : 's'}`,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Text>
                    <Text variant="caption" tone="accent" style={{ fontWeight: '700', marginTop: 2 }}>
                      Edit details
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => confirmDelete(v.id, v.name)}
                    accessibilityRole="button"
                    accessibilityLabel={`Delete ${v.name}`}
                    hitSlop={10}
                  >
                    <Ionicons name="trash-outline" size={18} color={colors.danger} />
                  </Pressable>
                </Row>
              </View>
            ))}
          </Surface>
        </View>
      ) : null}

      {adding ? (
        <View style={{ gap: space.lg }}>
          <Row justify="space-between" align="center">
            <Label>NEW VEHICLE</Label>
            {vehicles.length > 0 ? (
              <Pressable
                onPress={() => {
                  resetForm();
                  setAdding(false);
                }}
                hitSlop={10}
                accessibilityRole="button"
              >
                <Text variant="caption" tone="accent" style={{ fontWeight: '700' }}>
                  Cancel
                </Text>
              </Pressable>
            ) : null}
          </Row>
          <Field
            label="Name"
            value={name}
            onChangeText={setName}
            placeholder={nameFrom(make, model) || 'e.g. Toyota Aqua'}
            autoFocus
          />
          <Row gap={space.sm}>
            <Field label="Make (optional)" value={make} onChangeText={setMake} placeholder="Toyota" style={{ flex: 1.2 }} />
            <Field label="Model" value={model} onChangeText={setModel} placeholder="Aqua" style={{ flex: 1.2 }} />
            <Field
              label="Year"
              value={year}
              onChangeText={setYear}
              placeholder="2015"
              keyboardType="numeric"
              style={{ flex: 1 }}
            />
          </Row>
          <Field
            label="Registration (optional)"
            value={registration}
            onChangeText={setRegistration}
            placeholder="e.g. CAR-1234"
          />
          <PillSelect
            label="Type"
            options={(Object.keys(VEHICLE_KIND_LABEL) as VehicleKind[]).map((key) => ({
              key,
              label: VEHICLE_KIND_LABEL[key],
            }))}
            selectedKey={kind}
            onSelect={(key) => setKind(key as VehicleKind)}
          />
          <PillSelect
            label="Fuel"
            options={(Object.keys(FUEL_TYPE_LABEL) as FuelType[]).map((key) => ({
              key,
              label: FUEL_TYPE_LABEL[key],
            }))}
            selectedKey={fuelType}
            onSelect={(key) => setFuelType(key as FuelType)}
          />
          {/* New or used decides how the maintenance schedule starts: from
              delivery, or from "no record" until the user marks what was done. */}
          <PillSelect
            label="Bought"
            singleRow
            options={[
              { key: 'new', label: 'Brand new' },
              { key: 'used', label: 'Used' },
            ]}
            selectedKey={condition}
            onSelect={(key) => setCondition(key as VehicleCondition)}
          />
          <PillSelect
            label="Serviced every (optional)"
            singleRow
            options={(kind === 'bike' || kind === 'three_wheeler'
              ? ['2000', '3000', '5000']
              : ['5000', '7500', '10000', '15000']
            ).map((km) => ({ key: km, label: `${Number(km).toLocaleString()} km` }))}
            selectedKey={serviceKm || null}
            onSelect={(key) => setServiceKm((current) => (current === key ? '' : key))}
          />
          <DatePickerField label="Got it on" value={gotOn} onChange={setGotOn} />
          <Field
            label={
              gotOn.toDateString() === new Date().toDateString()
                ? 'Odometer now (km, optional)'
                : 'Odometer on that day (km, optional)'
            }
            value={odometerNow}
            onChangeText={setOdometerNow}
            placeholder={condition === 'new' ? 'e.g. 12' : 'e.g. 64000'}
            keyboardType="numeric"
          />
          {/* Take one now or pick an existing shot — both ways in are offered
              directly, since either is equally likely. */}
          <ImageUploader label="Photo" value={imageUri} onChange={setImageUri} />
        </View>
      ) : null}
    </Screen>
  );
}
