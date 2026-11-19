import { Ionicons } from '@expo/vector-icons';
import { Redirect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Image, View } from 'react-native';
import { ShareChoice, useAddOnOn, useWithAddOns } from '~/shared/components/ShareChoice';
import { IntakeContainer } from '~/shared/components/IntakeContainer';
import { BottomSheet, GradientButton, Label, Surface, Text } from '~/shared/components/ui';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { attachmentGate } from '~/shared/lib/attachmentGate';
import { formatBytes, safeExtension } from '~/shared/lib/fileKinds';
import { localRef } from '~/shared/lib/imageRef';
import { persistPickedFile } from '~/shared/lib/imageStorage';
import { setPendingHealthFile } from '~/shared/lib/pendingFile';
import { canReceiveSharedFiles, takeSharedFiles, titleForSharedFile, type SharedFile } from '~/shared/lib/shareInbox';
import { docFileRepo, docFolderRepo } from '~/db/repositories/documents';
import { healthDocumentRepo } from '~/db/repositories/health';
import { useAppSelector } from '~/store/useAppStore';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { FolderPicker } from '~/features/documents/components/FolderPicker';
import { generateTags, serialiseTags } from '~/features/documents/logic/tags';

/**
 * Where the share sheet's "Dayly" sends photos and files:
 *
 *   dayly://save-file?count=N&skipped=K
 *
 * The files themselves are on the share extension's pasteboard; they are
 * taken off it ONCE, on arrival, so a second open cannot import them twice.
 * Then it asks what to do: keep them in Documents (one file → the full
 * document form; several → one sheet that files them all), save one as a
 * health record, or have AI read a lab report. See FileChooser.
 */
export default function SaveFileIntake() {
  const close = useModalClose();
  const ready = useAppSelector((s) => s.ready);
  const params = useLocalSearchParams<{ skipped?: string }>();
  const [files] = useState<SharedFile[]>(() => takeSharedFiles());
  const [mode, setMode] = useState<'choose' | 'documents'>('choose');
  const skipped = Number(params.skipped ?? 0) || 0;

  if (!ready) return <IntakeContainer loading />;

  if (files.length === 0) {
    return (
      <IntakeContainer>
        <NothingArrived skipped={skipped} onClose={close} />
      </IntakeContainer>
    );
  }

  const single = files[0];
  if (mode === 'documents') {
    return (
      <IntakeContainer>
        {files.length === 1 ? (
          <Redirect
            href={{
              pathname: '/mini/documents/file',
              params: { uri: single.uri, name: single.name, mime: single.mimeType, size: String(single.size) },
            }}
          />
        ) : (
          <SaveManySheet files={files} skipped={skipped} onDone={close} />
        )}
      </IntakeContainer>
    );
  }
  return (
    <IntakeContainer>
      <FileChooser files={files} skipped={skipped} onClose={close} onDocuments={() => setMode('documents')} />
    </IntakeContainer>
  );
}

/**
 * What to do with shared photos and files: keep them in Documents, file one
 * as a health record, or have AI read a lab report. Add-ons that are off still
 * show, and switch on when chosen.
 */
function FileChooser({
  files,
  skipped,
  onClose,
  onDocuments,
}: {
  files: SharedFile[];
  skipped: number;
  onClose: () => void;
  onDocuments: () => void;
}) {
  const { colors, radius, space } = useTheme();
  const router = useRouter();
  const withAddOns = useWithAddOns();
  const docsOn = useAddOnOn('documents');
  const healthOn = useAddOnOn('health');
  const people = useAppSelector((s) => s.healthPeople);
  const [busy, setBusy] = useState(false);
  const readable = files.every((f) => f.mimeType.startsWith('image/') || f.mimeType === 'application/pdf');
  const total = files.reduce((sum, f) => sum + f.size, 0);

  async function persist(file: SharedFile): Promise<string> {
    const copied = await persistPickedFile(file.uri, safeExtension(file.name, file.mimeType === 'application/pdf' ? 'pdf' : 'jpg'));
    return localRef(copied) ?? copied;
  }

  const toHealthRecord = () =>
    withAddOns(['health'], async () => {
      setBusy(true);
      try {
        const stored = await persist(files[0]);
        setPendingHealthFile(stored, titleForSharedFile(files[0].name));
        router.replace({ pathname: '/mini/health/document', params: { shared: '1' } });
      } finally {
        setBusy(false);
      }
    });

  const toLabReport = () =>
    withAddOns(['health'], async () => {
      const person = people[0];
      if (!person) {
        Alert.alert('Add a family member first', 'Reports are kept per person. Add yourself, then share the report again.', [
          { text: 'Add a person', onPress: () => router.replace('/mini/health/person') },
          { text: 'Cancel', style: 'cancel' },
        ]);
        return;
      }
      setBusy(true);
      try {
        const ids: string[] = [];
        for (const f of files) {
          const stored = await persist(f);
          const doc = healthDocumentRepo.create({
            personId: person.id,
            title: titleForSharedFile(f.name),
            kind: 'report',
            imageUri: stored,
            documentDate: new Date(),
          });
          ids.push(doc.id);
        }
        router.replace({ pathname: '/mini/health/analyze', params: { person: person.id, docs: ids.join(',') } });
      } finally {
        setBusy(false);
      }
    });

  return (
    <BottomSheet visible asRoute scroll onClose={onClose} title="Shared to Dayly" eyebrow="What do you want to do?" icon="share-outline">
      <Surface>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md }}>
          <View style={{ flexDirection: 'row' }}>
            {files.slice(0, 3).map((f, i) =>
              f.mimeType.startsWith('image/') ? (
                <Image
                  key={f.uri}
                  source={{ uri: f.uri }}
                  style={{ width: 52, height: 52, borderRadius: radius.sm, marginLeft: i ? -18 : 0, borderWidth: 2, borderColor: colors.surface, backgroundColor: colors.surfaceSunken }}
                />
              ) : (
                <View
                  key={f.uri}
                  style={{
                    width: 52,
                    height: 52,
                    borderRadius: radius.sm,
                    marginLeft: i ? -18 : 0,
                    borderWidth: 2,
                    borderColor: colors.surface,
                    backgroundColor: colors.surfaceSunken,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Ionicons name="document-text-outline" size={22} color={colors.inkSecondary} />
                </View>
              ),
            )}
          </View>
          <View style={{ flex: 1 }}>
            <Text variant="bodyStrong" numberOfLines={1}>
              {files.length === 1 ? titleForSharedFile(files[0].name) : `${files.length} files`}
            </Text>
            <Text variant="caption" tone="secondary">
              {[formatBytes(total), skipped ? `${skipped} too big to bring` : null].filter(Boolean).join(' · ')}
            </Text>
          </View>
          {busy ? <ActivityIndicator color={colors.accent} /> : null}
        </View>
      </Surface>

      <View style={{ gap: space.sm }}>
        <Label>KEEP IT</Label>
        <ShareChoice
          icon="folder-open-outline"
          color="#CA8A04"
          title={files.length === 1 ? 'Keep in Documents' : `Keep all ${files.length} in Documents`}
          subtitle="In your folders, with a title, notes and tags"
          off={!docsOn}
          onPress={() => withAddOns(['documents'], onDocuments)}
        />
      </View>

      <View style={{ gap: space.sm }}>
        <Label>HEALTH</Label>
        {files.length === 1 ? (
          <ShareChoice
            icon="medkit-outline"
            color="#D6336C"
            title="Save as a health record"
            subtitle="A prescription, report, scan or bill — on a family member's timeline"
            off={!healthOn}
            onPress={() => void toHealthRecord()}
          />
        ) : null}
        {readable ? (
          <ShareChoice
            icon="flask-outline"
            color="#D6336C"
            title="Read a lab report with AI"
            subtitle="Every result in plain words, with what is high or low"
            ai
            off={!healthOn}
            onPress={() => void toLabReport()}
          />
        ) : null}
      </View>
    </BottomSheet>
  );
}

function NothingArrived({ skipped, onClose }: { skipped: number; onClose: () => void }) {
  const { colors, space } = useTheme();
  const message =
    skipped > 0
      ? 'What you shared was too big to bring across. Files up to about 80 MB in total work — try fewer at a time, or add them from Documents.'
      : canReceiveSharedFiles()
        ? 'Nothing came through. Try sharing it again.'
        : 'This version of Dayly cannot receive files yet. Install the latest build, then share again.';
  return (
    <BottomSheet visible asRoute onClose={onClose} title="Nothing to save" icon="alert-circle-outline">
      <View style={{ alignItems: 'center', gap: space.sm, paddingVertical: space.md }}>
        <Ionicons name="document-outline" size={32} color={colors.inkMuted} />
        <Text variant="body" tone="secondary" style={{ textAlign: 'center' }}>
          {message}
        </Text>
      </View>
    </BottomSheet>
  );
}

function SaveManySheet({ files, skipped, onDone }: { files: SharedFile[]; skipped: number; onDone: () => void }) {
  const { colors, radius, space } = useTheme();
  const folders = useMemo(() => docFolderRepo.all(), []);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const total = files.reduce((sum, f) => sum + f.size, 0);

  async function save() {
    setSaving(true);
    try {
      for (const file of files) {
        const copied = await persistPickedFile(file.uri, safeExtension(file.name, 'bin'));
        const title = titleForSharedFile(file.name);
        docFileRepo.create({
          title,
          description: null,
          tags: serialiseTags(generateTags({ title, fileName: file.name })),
          folderId,
          pinned: false,
          imageUri: localRef(copied),
          fileName: file.name,
          mimeType: file.mimeType,
          sizeBytes: file.size,
        });
      }
      attachmentGate().afterAttach();
      onDone();
    } catch (error) {
      Alert.alert('Could not save', error instanceof Error ? error.message : 'A file could not be copied.');
      setSaving(false);
    }
  }

  return (
    <BottomSheet
      visible
      asRoute
      scroll
      onClose={onDone}
      title={`Save ${files.length} documents`}
      eyebrow="Shared to Dayly"
      icon="documents-outline"
      iconColor="#CA8A04"
      footer={
        <GradientButton
          label={saving ? 'Saving…' : `Save ${files.length} documents`}
          icon="checkmark"
          disabled={saving}
          onPress={() => void save()}
        />
      }
    >
      <View style={{ gap: space.sm }}>
        <Label>{`FILES · ${formatBytes(total)}`}</Label>
        <Surface padded={false} style={{ overflow: 'hidden' }}>
          {files.map((file, i) => (
            <View
              key={file.uri}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: space.md,
                padding: space.md,
                borderTopWidth: i === 0 ? 0 : 1,
                borderTopColor: colors.hairline,
              }}
            >
              {file.mimeType.startsWith('image/') ? (
                <Image source={{ uri: file.uri }} style={{ width: 44, height: 44, borderRadius: radius.sm, backgroundColor: colors.surfaceSunken }} />
              ) : (
                <View style={{ width: 44, height: 44, borderRadius: radius.sm, backgroundColor: colors.surfaceSunken, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="document-text-outline" size={20} color={colors.inkSecondary} />
                </View>
              )}
              <View style={{ flex: 1 }}>
                <Text variant="bodyStrong" numberOfLines={1}>
                  {titleForSharedFile(file.name)}
                </Text>
                <Text variant="caption" tone="secondary" numberOfLines={1}>
                  {`${file.name} · ${formatBytes(file.size)}`}
                </Text>
              </View>
            </View>
          ))}
        </Surface>
        {skipped > 0 ? (
          <Text variant="caption" color={colors.pending}>
            {`${skipped} more ${skipped === 1 ? 'was' : 'were'} too big to bring across.`}
          </Text>
        ) : null}
      </View>

      <FolderPicker label="SAVE INTO" folders={folders} value={folderId} onChange={setFolderId} />

      <Text variant="caption" tone="muted" style={{ paddingHorizontal: space.xs }}>
        Each gets a title and tags from its name. Open one in Documents to rename it or add a note.
      </Text>
    </BottomSheet>
  );
}
