import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, TextInput, View } from 'react-native';
import { Field } from '~/shared/components/forms';
import { BottomSheet, GradientButton, Label, Surface, Text } from '~/shared/components/ui';
import { useModalClose } from '~/shared/hooks/useModalClose';
import { linkBoardRepo, savedLinkRepo } from '~/db/repositories/links';
import { settingsRepo } from '~/db/repositories/settings';
import type { LinkBoard } from '~/db/schema';
import { formatAmountInput, parseAmount } from '~/shared/lib/money';
import { useAppSelector } from '~/store/useAppStore';
import { useTheme } from '~/shared/theme/ThemeProvider';
import { boardKind, boardPath } from '~/features/links/logic/boards';
import { TITLE_MAX_WORDS, shortTitle, wordCount } from '~/features/links/logic/shortTitle';
import { findDuplicate } from '~/features/links/logic/linkList';
import type { LinkPreview } from '~/features/links/logic/linkPreview';
import { cleanUrl, fallbackTitle, firstUrl, platformOf, textAroundUrl } from '~/features/links/logic/linkUrl';
import { BoardPicker } from '~/features/links/components/BoardPicker';
import { clearPendingShare, peekPendingShare } from '~/features/links/logic/pendingShare';
import { LinkThumb, sourceLine } from '~/features/links/components/LinkParts';
import { cacheThumb, lookUp } from '~/features/links/services/linkService';
import { generateLinkTags } from '~/features/links/logic/linkTags';
import { TagEditor } from '~/shared/components/Tags';
import { parseTags, serialiseTags } from '~/shared/lib/tags';

/** The board the last link was saved to — the likeliest home for the next one. */
const LAST_BOARD_KEY = 'links.lastBoard';
const LOOKUP_DELAY_MS = 500;

/**
 * Save a link, or edit one (`?id=`).
 *
 * Arrives three ways: the share sheet (`?shared=` holds whatever the app
 * shared — "Check this out! https://vm.tiktok.com/…"), the Save a link
 * button (`?board=` when pressed inside a board), and Edit.
 *
 * The preview is looked up as soon as there is a link, and the title follows
 * it until the user types their own.
 */
export default function SaveLinkSheet() {
  const { colors, radius, space } = useTheme();
  const router = useRouter();
  const closeModal = useModalClose();
  const currency = useAppSelector((s) => s.currency);
  const params = useLocalSearchParams<{ id?: string; board?: string; shared?: string; trip?: string }>();

  const existing = useMemo(() => (params.id ? savedLinkRepo.byId(params.id) : undefined), [params.id]);
  const allLinks = useMemo(() => savedLinkRepo.all(), []);
  const [boards, setBoards] = useState<LinkBoard[]>(() => linkBoardRepo.all());

  // `?shared=1` means "the text is waiting in pendingShare" — see that file for why.
  const [sharedText] = useState(() => (params.shared === '1' ? peekPendingShare() : (params.shared ?? null)));
  const sharedUrl = firstUrl(sharedText);
  const sharedHint = textAroundUrl(sharedText);

  const [urlText, setUrlText] = useState(existing?.url ?? sharedUrl ?? '');
  const [title, setTitle] = useState(existing?.title ?? '');
  const [titleTouched, setTitleTouched] = useState(Boolean(existing));
  const [note, setNote] = useState(existing?.note ?? '');
  const [price, setPrice] = useState(existing?.priceMinor != null ? formatAmountInput(String(existing.priceMinor / 100)) : '');
  const [boardId, setBoardId] = useState<string | null>(() => {
    if (existing) return existing.boardId;
    if (params.board) return params.board;
    const last = settingsRepo.get(LAST_BOARD_KEY);
    return last && boards.some((b) => b.id === last) ? last : null;
  });
  /** Null = automatic: tags follow the title, caption and collection. */
  const [manualTags, setManualTags] = useState<string[] | null>(() =>
    existing?.tags != null ? parseTags(existing.tags) : null,
  );
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const [looking, setLooking] = useState(false);
  const [saving, setSaving] = useState(false);

  const url = cleanUrl(urlText.trim()) ?? firstUrl(urlText);
  const board = boards.find((b) => b.id === boardId);
  const kind = boardKind(board?.kind);
  const duplicate = url ? findDuplicate(allLinks, preview?.finalUrl ?? url, existing?.id) : null;
  const duplicateHome = duplicate ? boards.find((b) => b.id === duplicate.boardId) : undefined;
  const duplicateBoard = duplicate ? (duplicateHome ? boardPath(duplicateHome, boards) : 'Unsorted') : null;
  const boardLabel = board ? boardPath(board, boards) : null;

  // A board made from the "New board" chip comes back selected.
  const knownBoards = useRef(new Set(boards.map((b) => b.id)));
  useFocusEffect(
    useCallback(() => {
      const fresh = linkBoardRepo.all();
      const added = fresh.filter((b) => !knownBoards.current.has(b.id));
      knownBoards.current = new Set(fresh.map((b) => b.id));
      setBoards(fresh);
      if (added.length > 0) setBoardId(added[added.length - 1].id);
    }, []),
  );

  // Look the page up a moment after the link stops changing.
  useEffect(() => {
    if (!url || (existing && url === existing.url)) {
      setPreview(null);
      return;
    }
    let cancelled = false;
    setLooking(true);
    const timer = setTimeout(() => {
      void lookUp(url).then((found) => {
        if (cancelled) return;
        setPreview(found);
        setLooking(false);
      });
    }, LOOKUP_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      setLooking(false);
    };
  }, [url, existing]);

  // The title follows the preview until typed over. A place's own name, as
  // shared with it, beats the page title ("Google Maps"). Either way it is cut
  // to a short label; the whole caption is kept as the description.
  const fullAutoTitle = useMemo(() => {
    if (!url) return '';
    const platform = preview?.platform ?? platformOf(url);
    if (sharedHint && (platform === 'maps' || !preview?.title || preview.title === fallbackTitle(preview.finalUrl))) {
      return sharedHint;
    }
    return preview?.title ?? sharedHint ?? fallbackTitle(url);
  }, [url, preview, sharedHint]);
  const autoTitle = useMemo(() => shortTitle(fullAutoTitle), [fullAutoTitle]);
  const shownTitle = titleTouched ? title : autoTitle;
  const longTitle = wordCount(shownTitle) > TITLE_MAX_WORDS;
  const shortened = longTitle ? shortTitle(shownTitle) : '';

  const tagSuggestions = useMemo(
    () =>
      url
        ? generateLinkTags({
            title: shownTitle,
            description: preview?.description ?? existing?.description ?? sharedText,
            url: preview?.finalUrl ?? url,
            siteName: preview?.siteName ?? existing?.siteName,
            boardKind: board?.kind,
            boardName: board?.name,
          })
        : [],
    [url, shownTitle, preview, existing, sharedText, board],
  );
  const tags = manualTags ?? tagSuggestions;

  const canSave = Boolean(url) && shownTitle.trim().length > 0 && !saving;

  async function paste() {
    const text = await Clipboard.getStringAsync();
    const found = firstUrl(text);
    if (found) setUrlText(found);
  }

  async function save() {
    if (!canSave || !url) return;
    setSaving(true);
    const priceMinor = kind.hasPrices && price.trim() ? parseAmount(price) : null;
    // The long caption the short title was cut from is worth keeping for search.
    const cutFrom = fullAutoTitle && fullAutoTitle !== shownTitle.trim() ? fullAutoTitle : null;
    const fields = {
      url: preview?.finalUrl ?? url,
      title: shownTitle.trim(),
      note: note.trim() || null,
      boardId,
      priceMinor,
      currency: priceMinor != null ? currency : null,
      tags: serialiseTags(tags),
      ...(preview
        ? {
            platform: preview.platform,
            description: preview.description ?? cutFrom,
            imageUrl: preview.imageUrl,
            siteName: preview.siteName,
            author: preview.author,
            previewAt: new Date(),
          }
        : existing
          ? {}
          : { platform: platformOf(url), description: cutFrom }),
    };
    const saved = existing ? savedLinkRepo.update(existing.id, fields) : savedLinkRepo.create(fields);
    if (boardId) {
      settingsRepo.set(LAST_BOARD_KEY, boardId);
      linkBoardRepo.update(boardId, {}); // touch: a board just added to sorts first
    }
    // The picture downloads after the sheet closes; the list redraws when it lands.
    if (saved && preview?.imageUrl) void cacheThumb(saved.id, preview.imageUrl);
    clearPendingShare();
    closeModal();
    // Shared "into a trip": land on the trip, where the new link can update its plan.
    if (params.trip) {
      const tripId = params.trip;
      setTimeout(() => router.push(`/mini/trips/trip?id=${tripId}`), 350);
    }
  }

  const previewCard = url ? (
    <Surface padded={false} style={{ overflow: 'hidden' }}>
      <View style={{ flexDirection: 'row', gap: space.md, padding: space.md, alignItems: 'center' }}>
        <LinkThumb
          link={{
            id: existing?.id ?? '__draft__',
            imageUrl: preview?.imageUrl ?? existing?.imageUrl ?? null,
            platform: preview?.platform ?? existing?.platform ?? platformOf(url),
          }}
          width={72}
          height={72}
        />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong" numberOfLines={2}>
            {shownTitle || fallbackTitle(url)}
          </Text>
          <Text variant="caption" tone="secondary" numberOfLines={1}>
            {sourceLine({
              platform: preview?.platform ?? existing?.platform ?? platformOf(url),
              author: preview?.author ?? existing?.author ?? null,
              siteName: preview?.siteName ?? existing?.siteName ?? null,
              url,
            })}
          </Text>
          {looking ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <ActivityIndicator size="small" color={colors.inkMuted} />
              <Text variant="caption" tone="muted">
                Getting the preview…
              </Text>
            </View>
          ) : preview?.description ? (
            <Text variant="caption" tone="muted" numberOfLines={2}>
              {preview.description}
            </Text>
          ) : null}
        </View>
      </View>
    </Surface>
  ) : null;

  return (
    <BottomSheet
      visible
      asRoute
      scroll
      onClose={closeModal}
      title={existing ? 'Edit link' : 'Save a link'}
      eyebrow={params.shared ? 'Shared to Dayly' : boardLabel ? `To ${boardLabel}` : undefined}
      icon="link-outline"
      iconColor="#0284C7"
      footer={
        <GradientButton
          label={existing ? 'Save changes' : board ? `Save to ${board.name}` : 'Save link'}
          icon="checkmark"
          disabled={!canSave}
          onPress={() => void save()}
        />
      }
    >
      {previewCard}

      <View style={{ gap: space.sm }}>
        <Label>LINK</Label>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.sm,
            paddingLeft: space.md,
            paddingRight: space.xs,
            borderRadius: radius.md,
            borderWidth: 1,
            borderColor: urlText && !url ? colors.danger : colors.hairlineStrong,
            backgroundColor: colors.surface,
          }}
        >
          <Ionicons name="link-outline" size={18} color={colors.inkSecondary} />
          <TextInput
            value={urlText}
            onChangeText={setUrlText}
            placeholder="https://"
            placeholderTextColor={colors.inkFaint}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="url"
            autoFocus={!existing && !sharedUrl}
            accessibilityLabel="Link"
            style={{ flex: 1, paddingVertical: space.md, fontSize: 15, color: colors.ink }}
          />
          {urlText ? (
            <Pressable
              onPress={() => setUrlText('')}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Clear link"
              style={({ pressed }) => ({ padding: 4, opacity: pressed ? 0.6 : 1 })}
            >
              <Ionicons name="close-circle" size={20} color={colors.inkMuted} />
            </Pressable>
          ) : null}
          <Pressable
            onPress={() => void paste()}
            accessibilityRole="button"
            accessibilityLabel="Paste link"
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 4,
              paddingHorizontal: space.md,
              paddingVertical: space.sm,
              borderRadius: radius.sm,
              backgroundColor: pressed ? colors.accentSoft : 'transparent',
            })}
          >
            <Ionicons name="clipboard-outline" size={16} color={colors.accentInk} />
            <Text variant="small" color={colors.accentInk} style={{ fontWeight: '700' }}>
              Paste
            </Text>
          </Pressable>
        </View>
        {urlText && !url ? (
          <Text variant="caption" color={colors.danger}>
            That does not look like a web link.
          </Text>
        ) : params.shared && !sharedUrl ? (
          <Text variant="caption" tone="secondary">
            There was no link in what was shared. Paste one above.
          </Text>
        ) : null}
      </View>

      {duplicate ? (
        <View
          style={{
            flexDirection: 'row',
            gap: space.sm,
            alignItems: 'center',
            padding: space.md,
            borderRadius: radius.md,
            backgroundColor: colors.pendingSoft,
          }}
        >
          <Ionicons name="copy-outline" size={18} color={colors.pending} />
          <Text variant="small" style={{ flex: 1 }}>
            {`Already saved in ${duplicateBoard}. Saving again keeps both.`}
          </Text>
        </View>
      ) : null}

      <View style={{ gap: space.sm }}>
        <Field
          label="Title"
          value={shownTitle}
          onChangeText={(text) => {
            setTitle(text);
            setTitleTouched(true);
          }}
          placeholder="A few words — Ella rock hike"
          clearable
          maxLength={80}
        />
        {longTitle && shortened ? (
          <Pressable
            onPress={() => {
              setTitle(shortened);
              setTitleTouched(true);
            }}
            accessibilityRole="button"
            accessibilityLabel={`Shorten title to ${shortened}`}
            style={({ pressed }) => ({
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              alignSelf: 'flex-start',
              paddingHorizontal: space.md,
              paddingVertical: 6,
              borderRadius: radius.pill,
              backgroundColor: colors.accentSoft,
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <Ionicons name="cut-outline" size={14} color={colors.accentInk} />
            <Text variant="caption" color={colors.accentInk} style={{ fontWeight: '700', flexShrink: 1 }} numberOfLines={1}>
              {`Shorten to “${shortened}”`}
            </Text>
          </Pressable>
        ) : (
          <Text variant="caption" tone="muted" style={{ paddingHorizontal: space.xs }}>
            {`Short titles are easier to find — ${TITLE_MAX_WORDS} words or fewer.`}
          </Text>
        )}
      </View>

      <BoardPicker
        boards={boards}
        value={boardId}
        onChange={setBoardId}
        onNew={() => router.push('/mini/links/board-edit')}
        onNewSub={(parentId) => router.push(`/mini/links/board-edit?parent=${parentId}`)}
      />

      {url ? <TagEditor suggestions={tagSuggestions} manual={manualTags} onChange={setManualTags} hint="Suggested from the post" /> : null}

      {kind.hasPrices ? (
        <Field label={`Price (${currency})`} value={price} onChangeText={setPrice} placeholder="Not set" money />
      ) : null}

      <Field
        label="Note"
        value={note}
        onChangeText={setNote}
        placeholder={board?.kind === 'trip' ? 'Go early, it gets crowded' : 'Why you saved it'}
        multiline
        clearable
      />
    </BottomSheet>
  );
}
