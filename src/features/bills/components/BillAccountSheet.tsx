import React, { useEffect, useState } from 'react';
import { BottomSheet, GradientButton, Text } from '~/shared/components/ui';
import { useAppActions, useAppSelector } from '~/store/useAppStore';
import { BillAccountFields } from './BillAccountFields';
import { accountTail, findBillAccount, suggestNickname } from '~/features/bills/logic/billAccounts';

/**
 * Name one bill account and say which house it is for — opened from the
 * review screen's account row. Saving remembers it for every later message
 * about the same account.
 */
export function BillAccountSheet({
  accountNumber,
  biller,
  lineName,
  visible,
  onClose,
  onSaved,
}: {
  accountNumber: string;
  biller: string | null;
  lineName: string | null;
  visible: boolean;
  onClose: () => void;
  onSaved?: (houseId: string | null) => void;
}) {
  const accounts = useAppSelector((s) => s.billAccounts);
  const houses = useAppSelector((s) => s.houses);
  const { saveBillAccount } = useAppActions();
  const saved = findBillAccount(accounts, accountNumber);

  const [houseId, setHouseId] = useState<string | null>(saved?.houseId ?? null);
  // null = follow the suggestion as the house changes; a string = saved or typed.
  const [typedNickname, setTypedNickname] = useState<string | null>(saved?.nickname ?? null);

  useEffect(() => {
    if (!visible) return;
    setHouseId(saved?.houseId ?? houses.find((h) => h.isPrimary)?.id ?? null);
    setTypedNickname(saved?.nickname ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, accountNumber]);

  const tail = accountTail(accountNumber);
  const houseName = houses.find((h) => h.id === houseId)?.name ?? null;
  const placeholder = suggestNickname({ houseName, lineName, biller }) ?? `${biller ?? 'Bill'} ${tail}`;
  const nickname = typedNickname ?? placeholder;

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      icon="home-outline"
      eyebrow={`${biller ?? 'Bill'} account ${tail}`}
      title="Which house is this for?"
      footer={
        <GradientButton
          label="Save"
          icon="checkmark"
          onPress={() => {
            saveBillAccount({ accountNumber, biller, nickname: nickname.trim() || placeholder, houseId });
            onSaved?.(houseId);
            onClose();
          }}
        />
      }
    >
      <Text variant="body" tone="secondary">
        The bank only says the account number. Tell Dayly which house it belongs to once, and every bill and payment for
        it is counted there.
      </Text>
      <BillAccountFields
        houseId={houseId}
        onHouse={setHouseId}
        nickname={nickname}
        onNickname={setTypedNickname}
        nicknamePlaceholder={placeholder}
      />
    </BottomSheet>
  );
}
