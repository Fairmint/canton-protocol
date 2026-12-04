/**
 * `@fairmint/canton-protocol/token-standard`: the token commands a Canton wallet signs, read back from a Ledger JSON API
 * command, and the DA Utility Registry (CNTN) commands built from the registry's choice context. The CIP-56 token
 * standard (V1 and V2: transfers, transfer instructions, allocations), the DA Utility Registry's mint offers, burns and
 * preapprovals, and Splice Amulet's owner lock release. Pure and synchronous; no I/O: the caller fetches the registry's
 * choice context. See the README for the API.
 *
 * Each read accepts exactly the shape the standard (and the builders of DA's wallet SDK and Fairmint's node SDK) write,
 * and returns null for anything else, so a rule built on it is deny by default and an approval falls back to the raw
 * command. Optional fields the standard defines may be absent or null; any other key is refused.
 */
import { isContractId as isDamlContractId, parseNumeric, parseTemplateId } from './daml.js';
import { CantonProtocolError, invalidInput as protocolInvalidInput, isCantonProtocolError } from './errors.js';
import { parsePartyId } from './party-id.js';

export { CantonProtocolError, isCantonProtocolError, type CantonProtocolErrorCode } from './errors.js';

// ---- Templates, interfaces and limits ----

/** CIP-56 V1 transfer factory interface. */
export const TRANSFER_FACTORY_INTERFACE =
  '#splice-api-token-transfer-instruction-v1:Splice.Api.Token.TransferInstructionV1:TransferFactory';
/** CIP-56 V1 transfer instruction interface (a pending transfer offer). */
export const TRANSFER_INSTRUCTION_INTERFACE =
  '#splice-api-token-transfer-instruction-v1:Splice.Api.Token.TransferInstructionV1:TransferInstruction';
/** CIP-56 V2 transfer factory interface. */
export const TRANSFER_FACTORY_V2_INTERFACE =
  '#splice-api-token-transfer-instruction-v2:Splice.Api.Token.TransferInstructionV2:TransferFactory';
/** CIP-56 V2 transfer instruction interface. */
export const TRANSFER_INSTRUCTION_V2_INTERFACE =
  '#splice-api-token-transfer-instruction-v2:Splice.Api.Token.TransferInstructionV2:TransferInstruction';
/** CIP-56 V1 allocation factory interface. */
export const ALLOCATION_FACTORY_INTERFACE =
  '#splice-api-token-allocation-instruction-v1:Splice.Api.Token.AllocationInstructionV1:AllocationFactory';
/** CIP-56 V1 allocation interface. */
export const ALLOCATION_INTERFACE = '#splice-api-token-allocation-v1:Splice.Api.Token.AllocationV1:Allocation';
/** CIP-56 V2 allocation factory interface. */
export const ALLOCATION_FACTORY_V2_INTERFACE =
  '#splice-api-token-allocation-instruction-v2:Splice.Api.Token.AllocationInstructionV2:AllocationFactory';
/** CIP-56 V2 allocation interface. */
export const ALLOCATION_V2_INTERFACE = '#splice-api-token-allocation-v2:Splice.Api.Token.AllocationV2:Allocation';
/** DA Utility Registry templates. */
export const DA_MINT_OFFER_TEMPLATE = '#utility-registry-app-v0:Utility.Registry.App.V0.Model.Mint:MintOffer';
export const DA_ALLOCATION_FACTORY_TEMPLATE =
  '#utility-registry-app-v0:Utility.Registry.App.V0.Service.AllocationFactory:AllocationFactory';
export const DA_BURN_REQUEST_TEMPLATE = '#utility-registry-app-v0:Utility.Registry.App.V0.Model.Burn:BurnRequest';
export const DA_TRANSFER_PREAPPROVAL_TEMPLATE =
  '#utility-registry-app-v0:Utility.Registry.App.V0.Model.TransferPreapproval:TransferPreapproval';
/** Splice's locked Canton Coin holding. */
export const AMULET_LOCKED_AMULET_TEMPLATE = '#splice-amulet:Splice.Amulet:LockedAmulet';
/**
 * The owner's release of its own expired Canton Coin lock. Splice makes the owner its only controller and asserts the
 * lock's `expiresAt` has passed; it archives the `LockedAmulet` and creates the same `Amulet`, unlocked.
 */
export const AMULET_OWNER_EXPIRE_LOCK_CHOICE = 'LockedAmulet_OwnerExpireLockV2';

/** The token-standard metadata key a transfer's memo goes under. */
export const TRANSFER_REASON_META_KEY = 'splice.lfdecentralizedtrust.org/reason';
/** DA allows at most 10 instrument IDs per preapproval. */
export const MAX_PREAPPROVAL_INSTRUMENTS = 10;
/** A burn reference: no personal data (DA's operator and the registrar see it). */
export const BURN_REFERENCE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/u;
/** The longest transfer memo read. */
export const MAX_TRANSFER_MEMO_LENGTH = 280;
/** The longest mint offer rejection reason read. */
export const MAX_MINT_OFFER_REJECT_REASON_LENGTH = 280;
/**
 * The most parties a V2 `actors` list or a V2 settlement's `executors` may name, and the most entries an allocation's
 * leg sides, next-iteration funding or metadata may hold.
 */
export const MAX_TOKEN_LIST_LENGTH = 100;

const MAX_TEXT_LENGTH = 512;
const NAMESPACE_PATTERN = /^[0-9a-f]+$/u;
/** Marks a refusal the builder made itself (an `INVALID_INPUT` naming no input value). */
const BUILDER_REFUSAL = Symbol('buildCntnRegistryCommand refusal');

function invalidInput(message: string, field?: string): CantonProtocolError {
  const error = protocolInvalidInput(message, field);
  Object.defineProperty(error, BUILDER_REFUSAL, { value: true });
  return error;
}

const ISO_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/u;
/**
 * Characters an approval cannot show faithfully: C0/C1 controls, line and paragraph separators, every invisible format
 * character (Unicode `Cf`), every other default-ignorable code point, lone surrogates, private-use and unassigned code
 * points, and the blank-glyph fillers in none of those classes (U+2800, U+16FE4, U+1D159).
 */
const INVISIBLE_CHARACTER =
  // Each listed character stands alone: the class matches single code points, never a combined sequence.
  // eslint-disable-next-line no-misleading-character-class
  /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}\u2800\u{16FE4}\u{1D159}]/u;

// ---- Types ----

/**
 * A token action: `<object>.<verb>`, one per CIP-56 token-standard, DA Utility Registry (CNTN) or Splice Amulet choice
 * read. The names are frozen: fields and variants of {@link CantonTokenCommand} are append-only.
 */
export type CantonTokenAction =
  | 'transfer'
  | 'transfer.accept'
  | 'transfer.reject'
  | 'transfer.withdraw'
  | 'mintOffer.accept'
  | 'mintOffer.reject'
  | 'burn.request'
  | 'burn.cancel'
  | 'preapproval.create'
  | 'preapproval.remove'
  | 'lock.release'
  | 'allocation.allocate'
  | 'allocation.withdraw'
  | 'allocation.execute';

/** The DA Utility Registry (CNTN) actions, the ones {@link buildCntnRegistryCommand} builds. */
export const CNTN_TOKEN_ACTIONS = Object.freeze([
  'transfer',
  'transfer.accept',
  'transfer.reject',
  'transfer.withdraw',
  'mintOffer.accept',
  'mintOffer.reject',
  'burn.request',
  'burn.cancel',
  'preapproval.create',
  'preapproval.remove',
] as const satisfies readonly CantonTokenAction[]);

/** A token-standard instrument: its admin party and its ID. */
export interface CantonInstrumentId {
  readonly admin: string;
  readonly id: string;
}

/** A CIP-56 V2 account: its owner, its provider (null when none) and its ID (`""` for the owner's default account). */
export interface CantonTokenAccount {
  readonly owner: string;
  readonly provider: string | null;
  readonly id: string;
}

/** The registry's choice context (`extraArgs.context.values`), as signed. */
export type CantonChoiceContextValues = Readonly<Record<string, unknown>>;

/** An action on one contract with the registry's choice context, as signed. */
interface CantonChoiceContextCommand<A extends CantonTokenAction> {
  readonly action: A;
  readonly contractId: string;
  /** The registry's choice context (`extraArgs.context.values`), as signed. */
  readonly choiceContext: CantonChoiceContextValues;
}

/** A CIP-56 choice on one contract: its standard version, and (V2) the parties acting. */
interface CantonStandardChoiceCommand<A extends CantonTokenAction> extends CantonChoiceContextCommand<A> {
  readonly standard: 'v1' | 'v2';
  /** The parties acting (V2 only). */
  readonly actors?: readonly string[];
}

/**
 * Token-standard `Metadata` values as signed: at most {@link MAX_TOKEN_LIST_LENGTH} entries, each key an identifier and
 * each value bounded text (possibly empty), none with hidden characters. The standard has wallets copy a settlement's
 * metadata verbatim, so it is read (and shown), never interpreted.
 */
export type CantonTokenMetadata = Readonly<Record<string, string>>;

/** A V1 allocation's settlement (`SettlementInfo`). */
export interface CantonSettlementV1 {
  readonly executor: string;
  readonly settlementRef: { readonly id: string; readonly cid: string | null };
  readonly requestedAt: string;
  readonly allocateBefore: string;
  readonly settleBefore: string;
  /** The settlement's metadata, as signed. */
  readonly meta: CantonTokenMetadata;
}

/** A V1 allocation's transfer leg. */
export interface CantonTransferLegV1 {
  readonly sender: string;
  readonly receiver: string;
  readonly amount: string;
  readonly instrumentId: CantonInstrumentId;
  /** The leg's metadata, as signed. */
  readonly meta: CantonTokenMetadata;
}

/** A V2 allocation's settlement (`SettlementInfo`). */
export interface CantonSettlementV2 {
  readonly executors: readonly string[];
  readonly id: string;
  readonly cid: string | null;
  /** The settlement's metadata, as signed. */
  readonly meta: CantonTokenMetadata;
}

/** One side of a V2 transfer leg the allocation funds or receives. */
export interface CantonTransferLegSideV2 {
  readonly transferLegId: string;
  readonly side: 'SenderSide' | 'ReceiverSide';
  readonly otherside: CantonTokenAccount;
  readonly amount: string;
  /** The instrument's ID; its admin is the allocation's `admin`. */
  readonly instrumentId: string;
  /** The leg side's metadata, as signed. */
  readonly meta: CantonTokenMetadata;
}

/**
 * A V2 allocation (`AllocationSpecification`). `transferLegSides` is empty only for an iterated settlement
 * (`nextIterationFunding` not null, possibly `{}`): the executors add the legs of each iteration.
 */
export interface CantonAllocationSpecificationV2 {
  readonly admin: string;
  readonly authorizer: CantonTokenAccount;
  readonly transferLegSides: readonly CantonTransferLegSideV2[];
  readonly settlementDeadline: string | null;
  /**
   * Amounts (zero or more) reserved for the next settlement iteration, by instrument ID. null: iterated settlement is
   * off (absent or null as signed); `{}`: it is on with nothing reserved.
   */
  readonly nextIterationFunding: Readonly<Record<string, string>> | null;
  readonly committed: boolean;
  /** The allocation's metadata (an application's own keys, for iterated settlement), as signed. */
  readonly meta: CantonTokenMetadata;
}

/** A token command, read back: what it does, with the fields an approval or a rule needs. */
export type CantonTokenCommand =
  | {
      readonly action: 'transfer';
      /** The token-standard version the command is written in. */
      readonly standard: 'v1' | 'v2';
      readonly factoryId: string;
      /** The instrument admin the sender expects (V1 only). */
      readonly expectedAdmin?: string;
      /** The parties acting (V2 only). */
      readonly actors?: readonly string[];
      /** The sender's party (V2: the sender account's owner). */
      readonly sender: string;
      /** The receiver's party (V2: the receiver account's owner). */
      readonly receiver: string;
      /** The sender's account (V2 only). */
      readonly senderAccount?: CantonTokenAccount;
      /** The receiver's account (V2 only). */
      readonly receiverAccount?: CantonTokenAccount;
      readonly amount: string;
      readonly instrumentId: CantonInstrumentId;
      readonly requestedAt: string;
      readonly executeBefore: string;
      readonly inputHoldingCids: readonly string[];
      /** The registry's choice context (`extraArgs.context.values`), as signed. */
      readonly choiceContext: CantonChoiceContextValues;
      /** The memo (`meta` reason), when the transfer carries one. */
      readonly memo?: string;
      readonly meta: Readonly<Record<string, string>>;
    }
  | CantonStandardChoiceCommand<'transfer.accept'>
  | CantonStandardChoiceCommand<'transfer.reject'>
  | CantonStandardChoiceCommand<'transfer.withdraw'>
  | CantonChoiceContextCommand<'mintOffer.accept'>
  | {
      readonly action: 'mintOffer.reject';
      readonly contractId: string;
      /** The holder's reason: bounded text an approval shows exactly as signed. */
      readonly reason: string;
    }
  | {
      readonly action: 'burn.request';
      readonly factoryId: string;
      readonly expectedAdmin: string;
      readonly holder: string;
      readonly amount: string;
      readonly instrumentId: CantonInstrumentId;
      readonly reference: string;
      readonly requestedAt: string;
      readonly executeBefore: string;
      readonly holdingCids: readonly string[];
      /** The registry's choice context (`extraArgs.context.values`), as signed. */
      readonly choiceContext: CantonChoiceContextValues;
    }
  | { readonly action: 'burn.cancel'; readonly contractId: string }
  | {
      readonly action: 'preapproval.create';
      readonly operator: string;
      readonly receiver: string;
      readonly instrumentAdmin: string;
      /** Empty: every instrument of the admin. */
      readonly instrumentIds: readonly string[];
    }
  | { readonly action: 'preapproval.remove'; readonly contractId: string; readonly actor: string }
  | {
      /** The owner releases its own expired Canton Coin lock (`LockedAmulet_OwnerExpireLockV2`). */
      readonly action: 'lock.release';
      /** The `LockedAmulet`. */
      readonly contractId: string;
    }
  | {
      readonly action: 'allocation.allocate';
      readonly standard: 'v1';
      /** The allocation factory. */
      readonly factoryId: string;
      readonly expectedAdmin: string;
      readonly settlement: CantonSettlementV1;
      readonly transferLegId: string;
      readonly transferLeg: CantonTransferLegV1;
      readonly requestedAt: string;
      readonly inputHoldingCids: readonly string[];
      readonly choiceContext: CantonChoiceContextValues;
    }
  | {
      readonly action: 'allocation.allocate';
      readonly standard: 'v2';
      /** The allocation factory. */
      readonly factoryId: string;
      readonly actors: readonly string[];
      readonly settlement: CantonSettlementV2;
      readonly allocation: CantonAllocationSpecificationV2;
      readonly requestedAt: string;
      readonly inputHoldingCids: readonly string[];
      readonly choiceContext: CantonChoiceContextValues;
    }
  /** The allocation's `contractId`. */
  | CantonStandardChoiceCommand<'allocation.withdraw'>
  /** The allocation's `contractId` (V1 only: V2 settles through a settlement factory). */
  | (CantonChoiceContextCommand<'allocation.execute'> & { readonly standard: 'v1' });

/** The command of one action (or of each action of a union), narrowed from {@link CantonTokenCommand}. */
export type CantonTokenCommandOf<A extends CantonTokenAction> = Extract<CantonTokenCommand, { readonly action: A }>;

/** One Ledger JSON API v2 command body: the fields of its kind (template ID, contract ID, choice, arguments). */
export type CantonLedgerCommandBody = Readonly<Record<string, unknown>>;

/** One Ledger JSON API v2 command (as CIP-0103 carries it): exactly one of the four command kinds. */
export type CantonLedgerCommand =
  | {
      readonly CreateCommand: CantonLedgerCommandBody;
      readonly ExerciseCommand?: never;
      readonly CreateAndExerciseCommand?: never;
      readonly ExerciseByKeyCommand?: never;
    }
  | {
      readonly CreateCommand?: never;
      readonly ExerciseCommand: CantonLedgerCommandBody;
      readonly CreateAndExerciseCommand?: never;
      readonly ExerciseByKeyCommand?: never;
    }
  | {
      readonly CreateCommand?: never;
      readonly ExerciseCommand?: never;
      readonly CreateAndExerciseCommand: CantonLedgerCommandBody;
      readonly ExerciseByKeyCommand?: never;
    }
  | {
      readonly CreateCommand?: never;
      readonly ExerciseCommand?: never;
      readonly CreateAndExerciseCommand?: never;
      readonly ExerciseByKeyCommand: CantonLedgerCommandBody;
    };

/** A contract disclosed with a submission (Ledger JSON API v2 `DisclosedContract`, with its contract ID). */
export interface CantonDisclosedContract {
  readonly templateId?: string;
  readonly contractId: string;
  readonly createdEventBlob: string;
  readonly synchronizerId?: string;
}

// ---- The reader ----

/**
 * Reads one Ledger JSON API command as a token action, or null when it is not exactly one of the token commands this
 * entry reads (another template, choice or command kind, or an argument of another shape). Throws nothing.
 */
export function parseCantonTokenCommand(command: unknown): CantonTokenCommand | null {
  try {
    if (!isRecord(command)) return null;
    const kinds = Object.keys(command);
    if (kinds.length !== 1) return null;
    const kind = kinds[0] as string;
    const body = command[kind];
    if (!isRecord(body)) return null;
    if (kind === 'CreateCommand') {
      return hasKeys(body, ['templateId', 'createArguments']) && body['templateId'] === DA_TRANSFER_PREAPPROVAL_TEMPLATE
        ? readPreapprovalCreate(body['createArguments'])
        : null;
    }
    if (kind !== 'ExerciseCommand' || !hasKeys(body, ['templateId', 'contractId', 'choice', 'choiceArgument'])) {
      return null;
    }
    const { templateId, contractId, choice, choiceArgument: argument } = body;
    if (!isContractId(contractId) || typeof templateId !== 'string' || typeof choice !== 'string') return null;
    switch (`${templateId} ${choice}`) {
      case `${TRANSFER_FACTORY_INTERFACE} TransferFactory_Transfer`:
        return readTransfer('v1', contractId, argument);
      case `${TRANSFER_FACTORY_V2_INTERFACE} TransferFactory_Transfer`:
        return readTransfer('v2', contractId, argument);
      case `${TRANSFER_INSTRUCTION_INTERFACE} TransferInstruction_Accept`:
        return readStandardChoice('transfer.accept', 'v1', contractId, argument);
      case `${TRANSFER_INSTRUCTION_INTERFACE} TransferInstruction_Reject`:
        return readStandardChoice('transfer.reject', 'v1', contractId, argument);
      case `${TRANSFER_INSTRUCTION_INTERFACE} TransferInstruction_Withdraw`:
        return readStandardChoice('transfer.withdraw', 'v1', contractId, argument);
      case `${TRANSFER_INSTRUCTION_V2_INTERFACE} TransferInstruction_Accept`:
        return readStandardChoice('transfer.accept', 'v2', contractId, argument);
      case `${TRANSFER_INSTRUCTION_V2_INTERFACE} TransferInstruction_Reject`:
        return readStandardChoice('transfer.reject', 'v2', contractId, argument);
      case `${TRANSFER_INSTRUCTION_V2_INTERFACE} TransferInstruction_Withdraw`:
        return readStandardChoice('transfer.withdraw', 'v2', contractId, argument);
      case `${ALLOCATION_FACTORY_INTERFACE} AllocationFactory_Allocate`:
        return readAllocateV1(contractId, argument);
      case `${ALLOCATION_FACTORY_V2_INTERFACE} AllocationFactory_Allocate`:
        return readAllocateV2(contractId, argument);
      case `${ALLOCATION_INTERFACE} Allocation_Withdraw`:
        return readStandardChoice('allocation.withdraw', 'v1', contractId, argument);
      case `${ALLOCATION_V2_INTERFACE} Allocation_Withdraw`:
        return readStandardChoice('allocation.withdraw', 'v2', contractId, argument);
      case `${ALLOCATION_INTERFACE} Allocation_ExecuteTransfer`:
        return readStandardChoice('allocation.execute', 'v1', contractId, argument);
      case `${DA_MINT_OFFER_TEMPLATE} MintOffer_Accept`: {
        const choiceContext = onlyExtraArgs(argument);
        return choiceContext && { action: 'mintOffer.accept', contractId, choiceContext };
      }
      case `${DA_MINT_OFFER_TEMPLATE} MintOffer_Reject`: {
        if (!isRecord(argument) || !hasKeys(argument, ['reason', 'extraArgs']) || argument['extraArgs'] !== null) {
          return null;
        }
        const reason = argument['reason'];
        return isText(reason, MAX_MINT_OFFER_REJECT_REASON_LENGTH)
          ? { action: 'mintOffer.reject', contractId, reason }
          : null;
      }
      case `${DA_ALLOCATION_FACTORY_TEMPLATE} AllocationFactory_RequestBurn`:
        return readBurn(contractId, argument);
      case `${DA_BURN_REQUEST_TEMPLATE} BurnRequest_Cancel`:
        return isRecord(argument) && hasKeys(argument, ['extraArgs']) && argument['extraArgs'] === null
          ? { action: 'burn.cancel', contractId }
          : null;
      case `${DA_TRANSFER_PREAPPROVAL_TEMPLATE} TransferPreapproval_Withdraw`: {
        if (!isRecord(argument) || !hasKeys(argument, ['actor'])) return null;
        const actor = argument['actor'];
        return isPartyId(actor) ? { action: 'preapproval.remove', contractId, actor } : null;
      }
      case `${AMULET_LOCKED_AMULET_TEMPLATE} ${AMULET_OWNER_EXPIRE_LOCK_CHOICE}`:
        // The choice takes no argument: `{}`.
        return isRecord(argument) && hasKeys(argument, []) ? { action: 'lock.release', contractId } : null;
      default:
        return null;
    }
  } catch {
    // A throwing getter or proxy is not a command a wallet built.
    return null;
  }
}

/**
 * Whether a command targets a token template, interface or choice by what it names, whatever its shape: any command
 * kind whose template's `Module:Entity` is one this entry reads (by package name or package ID), or whose choice is
 * one of its choices. Broader than {@link parseCantonTokenCommand} on purpose: a command this is true of and that
 * reader cannot read is a token command in another form, never an ordinary one. Throws nothing.
 */
export function targetsCantonToken(command: unknown): boolean {
  try {
    if (!isRecord(command)) return false;
    for (const body of Object.values(command)) {
      if (!isRecord(body)) continue;
      const name = qualifiedName(body['templateId']);
      if (name !== undefined && TOKEN_TARGETS.some((target) => qualifiedName(target) === name)) return true;
      const choice = body['choice'];
      if (typeof choice === 'string' && TOKEN_CHOICES.includes(choice)) return true;
    }
    return false;
  } catch {
    // A throwing getter or proxy: treated as a token command (refused), never as an ordinary one.
    return true;
  }
}

const TOKEN_TARGETS: readonly string[] = [
  TRANSFER_FACTORY_INTERFACE,
  TRANSFER_INSTRUCTION_INTERFACE,
  TRANSFER_FACTORY_V2_INTERFACE,
  TRANSFER_INSTRUCTION_V2_INTERFACE,
  ALLOCATION_FACTORY_INTERFACE,
  ALLOCATION_INTERFACE,
  ALLOCATION_FACTORY_V2_INTERFACE,
  ALLOCATION_V2_INTERFACE,
  AMULET_LOCKED_AMULET_TEMPLATE,
  DA_MINT_OFFER_TEMPLATE,
  DA_ALLOCATION_FACTORY_TEMPLATE,
  DA_BURN_REQUEST_TEMPLATE,
  DA_TRANSFER_PREAPPROVAL_TEMPLATE,
];

const TOKEN_CHOICES: readonly string[] = [
  'TransferFactory_Transfer',
  'TransferInstruction_Accept',
  'TransferInstruction_Reject',
  'TransferInstruction_Withdraw',
  'AllocationFactory_Allocate',
  'Allocation_Withdraw',
  'Allocation_ExecuteTransfer',
  'MintOffer_Accept',
  'MintOffer_Reject',
  'AllocationFactory_RequestBurn',
  'BurnRequest_Cancel',
  'TransferPreapproval_Withdraw',
  AMULET_OWNER_EXPIRE_LOCK_CHOICE,
];

/** A template ID's `Module:Entity`, whatever its package reference; undefined when it is not a template ID. */
function qualifiedName(templateId: unknown): string | undefined {
  if (typeof templateId !== 'string') return undefined;
  const at = templateId.indexOf(':');
  return at < 0 ? undefined : templateId.slice(at + 1);
}

function readTransfer(standard: 'v1' | 'v2', factoryId: string, argument: unknown): CantonTokenCommand | null {
  if (!isRecord(argument)) return null;
  let head: { expectedAdmin: string } | { actors: readonly string[] };
  if (standard === 'v1') {
    const expectedAdmin = argument['expectedAdmin'];
    if (!hasKeys(argument, ['expectedAdmin', 'transfer', 'extraArgs']) || !isPartyId(expectedAdmin)) return null;
    head = { expectedAdmin };
  } else {
    const actors = hasKeys(argument, ['actors', 'transfer', 'extraArgs']) ? readParties(argument['actors']) : null;
    if (!actors) return null;
    head = { actors };
  }
  const choiceContext = readExtraArgs(argument['extraArgs']);
  const transfer = argument['transfer'];
  if (
    !choiceContext ||
    !isRecord(transfer) ||
    !hasKeys(transfer, [
      'sender',
      'receiver',
      'amount',
      'instrumentId',
      'requestedAt',
      'executeBefore',
      'inputHoldingCids',
      'meta',
    ])
  ) {
    return null;
  }
  const { amount, requestedAt, executeBefore } = transfer;
  const instrumentId = readInstrumentId(transfer['instrumentId']);
  const inputHoldingCids = readContractIds(transfer['inputHoldingCids']);
  const meta = readTransferMeta(transfer['meta']);
  let parties: Pick<
    CantonTokenCommandOf<'transfer'>,
    'sender' | 'receiver' | 'senderAccount' | 'receiverAccount'
  > | null = null;
  if (standard === 'v1') {
    const { sender, receiver } = transfer;
    if (isPartyId(sender) && isPartyId(receiver)) parties = { sender, receiver };
  } else {
    const senderAccount = readAccount(transfer['sender']);
    const receiverAccount = readAccount(transfer['receiver']);
    if (senderAccount && receiverAccount) {
      parties = { sender: senderAccount.owner, receiver: receiverAccount.owner, senderAccount, receiverAccount };
    }
  }
  if (
    !parties ||
    !isAmount(amount) ||
    !instrumentId ||
    !isTime(requestedAt) ||
    !isTime(executeBefore) ||
    !inputHoldingCids ||
    !meta
  ) {
    return null;
  }
  const memo = meta[TRANSFER_REASON_META_KEY];
  return {
    action: 'transfer',
    standard,
    factoryId,
    ...head,
    ...parties,
    amount,
    instrumentId,
    requestedAt,
    executeBefore,
    inputHoldingCids,
    choiceContext,
    ...(memo !== undefined ? { memo } : {}),
    meta,
  };
}

/** A CIP-56 choice whose argument is `{ extraArgs }` (V1) or `{ actors, extraArgs }` (V2). */
function readStandardChoice<A extends 'transfer.accept' | 'transfer.reject' | 'transfer.withdraw'>(
  action: A,
  standard: 'v1' | 'v2',
  contractId: string,
  argument: unknown
): CantonStandardChoiceCommand<A> | null;
function readStandardChoice(
  action: 'allocation.withdraw' | 'allocation.execute',
  standard: 'v1' | 'v2',
  contractId: string,
  argument: unknown
): CantonTokenCommand | null;
function readStandardChoice(
  action: CantonTokenAction,
  standard: 'v1' | 'v2',
  contractId: string,
  argument: unknown
): CantonTokenCommand | null {
  if (standard === 'v1') {
    const choiceContext = onlyExtraArgs(argument);
    return choiceContext && ({ action, standard, contractId, choiceContext } as CantonTokenCommand);
  }
  if (!isRecord(argument) || !hasKeys(argument, ['actors', 'extraArgs'])) return null;
  const actors = readParties(argument['actors']);
  const choiceContext = readExtraArgs(argument['extraArgs']);
  return actors && choiceContext
    ? ({ action, standard, contractId, actors, choiceContext } as CantonTokenCommand)
    : null;
}

function readAllocateV1(factoryId: string, argument: unknown): CantonTokenCommand | null {
  if (
    !isRecord(argument) ||
    !hasKeys(argument, ['expectedAdmin', 'allocation', 'requestedAt', 'inputHoldingCids', 'extraArgs'])
  ) {
    return null;
  }
  const { expectedAdmin, allocation, requestedAt } = argument;
  const inputHoldingCids = readContractIds(argument['inputHoldingCids']);
  const choiceContext = readExtraArgs(argument['extraArgs']);
  if (
    !isPartyId(expectedAdmin) ||
    !isTime(requestedAt) ||
    !inputHoldingCids ||
    !choiceContext ||
    !isRecord(allocation) ||
    !hasKeys(allocation, ['settlement', 'transferLegId', 'transferLeg'])
  ) {
    return null;
  }
  const { settlement, transferLegId, transferLeg: leg } = allocation;
  if (
    !isIdentifier(transferLegId) ||
    !isRecord(settlement) ||
    !hasKeys(settlement, ['executor', 'settlementRef', 'requestedAt', 'allocateBefore', 'settleBefore', 'meta']) ||
    !isRecord(leg) ||
    !hasKeys(leg, ['sender', 'receiver', 'amount', 'instrumentId', 'meta'])
  ) {
    return null;
  }
  const { executor, settlementRef: ref, allocateBefore, settleBefore } = settlement;
  const { sender, receiver, amount } = leg;
  const instrumentId = readInstrumentId(leg['instrumentId']);
  const settlementMeta = readMeta(settlement['meta']);
  const legMeta = readMeta(leg['meta']);
  const cid = isRecord(ref) && hasKeys(ref, ['id'], ['cid']) ? readOptional(ref['cid'], isContractId) : undefined;
  if (
    !isPartyId(executor) ||
    cid === undefined ||
    !isIdentifier((ref as Record<string, unknown>)['id']) ||
    !isTime(settlement['requestedAt']) ||
    !isTime(allocateBefore) ||
    !isTime(settleBefore) ||
    !settlementMeta ||
    !isPartyId(sender) ||
    !isPartyId(receiver) ||
    !isAmount(amount) ||
    !instrumentId ||
    !legMeta
  ) {
    return null;
  }
  return {
    action: 'allocation.allocate',
    standard: 'v1',
    factoryId,
    expectedAdmin,
    settlement: {
      executor,
      settlementRef: { id: (ref as Record<string, string>)['id'] as string, cid },
      requestedAt: settlement['requestedAt'],
      allocateBefore,
      settleBefore,
      meta: settlementMeta,
    },
    transferLegId,
    transferLeg: { sender, receiver, amount, instrumentId, meta: legMeta },
    requestedAt,
    inputHoldingCids,
    choiceContext,
  };
}

function readAllocateV2(factoryId: string, argument: unknown): CantonTokenCommand | null {
  if (
    !isRecord(argument) ||
    !hasKeys(argument, ['settlement', 'allocation', 'requestedAt', 'inputHoldingCids', 'actors', 'extraArgs'])
  ) {
    return null;
  }
  const { settlement, allocation, requestedAt } = argument;
  const actors = readParties(argument['actors']);
  const inputHoldingCids = readContractIds(argument['inputHoldingCids']);
  const choiceContext = readExtraArgs(argument['extraArgs']);
  if (
    !actors ||
    !isTime(requestedAt) ||
    !inputHoldingCids ||
    !choiceContext ||
    !isRecord(settlement) ||
    !hasKeys(settlement, ['executors', 'id', 'meta'], ['cid']) ||
    !isRecord(allocation) ||
    !hasKeys(
      allocation,
      ['admin', 'authorizer', 'transferLegSides', 'committed', 'meta'],
      ['settlementDeadline', 'nextIterationFunding']
    )
  ) {
    return null;
  }
  const executors = readParties(settlement['executors']);
  const settlementId = settlement['id'];
  const cid = readOptional(settlement['cid'], isContractId);
  const { admin, committed } = allocation;
  const authorizer = readAccount(allocation['authorizer']);
  const settlementDeadline = readOptional(allocation['settlementDeadline'], isTime);
  const nextIterationFunding = readOptional(allocation['nextIterationFunding'], isFunding);
  const settlementMeta = readMeta(settlement['meta']);
  const allocationMeta = readMeta(allocation['meta']);
  const sides = allocation['transferLegSides'];
  if (
    !executors ||
    !isIdentifier(settlementId) ||
    cid === undefined ||
    !settlementMeta ||
    !isPartyId(admin) ||
    !authorizer ||
    settlementDeadline === undefined ||
    nextIterationFunding === undefined ||
    typeof committed !== 'boolean' ||
    !allocationMeta ||
    !Array.isArray(sides) ||
    sides.length > MAX_TOKEN_LIST_LENGTH ||
    // Splice's `isValidAllocationSpecificationV2`: empty leg sides only for iterated settlement (funding not None).
    (sides.length === 0 && nextIterationFunding === null)
  ) {
    return null;
  }
  const transferLegSides: CantonTransferLegSideV2[] = [];
  for (const side of sides as unknown[]) {
    if (!isRecord(side) || !hasKeys(side, ['transferLegId', 'side', 'otherside', 'amount', 'instrumentId', 'meta'])) {
      return null;
    }
    const { transferLegId, amount, instrumentId } = side;
    const which = side['side'];
    const otherside = readAccount(side['otherside']);
    const meta = readMeta(side['meta']);
    if (
      !isIdentifier(transferLegId) ||
      (which !== 'SenderSide' && which !== 'ReceiverSide') ||
      !otherside ||
      !isAmount(amount) ||
      !isIdentifier(instrumentId) ||
      !meta
    ) {
      return null;
    }
    transferLegSides.push({ transferLegId, side: which, otherside, amount, instrumentId, meta });
  }
  return {
    action: 'allocation.allocate',
    standard: 'v2',
    factoryId,
    actors,
    settlement: { executors, id: settlementId, cid, meta: settlementMeta },
    allocation: {
      admin,
      authorizer,
      transferLegSides,
      settlementDeadline,
      nextIterationFunding: nextIterationFunding && { ...nextIterationFunding },
      committed,
      meta: allocationMeta,
    },
    requestedAt,
    inputHoldingCids,
    choiceContext,
  };
}

function readBurn(factoryId: string, argument: unknown): CantonTokenCommand | null {
  if (!isRecord(argument) || !hasKeys(argument, ['expectedAdmin', 'burn', 'holdingCids', 'extraArgs'])) return null;
  const choiceContext = readExtraArgs(argument['extraArgs']);
  const { expectedAdmin, burn } = argument;
  const holdingCids = readContractIds(argument['holdingCids']);
  if (
    !choiceContext ||
    !isPartyId(expectedAdmin) ||
    !holdingCids ||
    !isRecord(burn) ||
    !hasKeys(burn, ['instrumentId', 'amount', 'holder', 'reference', 'requestedAt', 'executeBefore', 'meta'])
  ) {
    return null;
  }
  const { amount, holder, reference, requestedAt, executeBefore } = burn;
  const instrumentId = readInstrumentId(burn['instrumentId']);
  if (
    !instrumentId ||
    !isAmount(amount) ||
    !isPartyId(holder) ||
    typeof reference !== 'string' ||
    !BURN_REFERENCE_PATTERN.test(reference) ||
    !isTime(requestedAt) ||
    !isTime(executeBefore) ||
    !isEmptyMeta(burn['meta'])
  ) {
    return null;
  }
  return {
    action: 'burn.request',
    factoryId,
    expectedAdmin,
    holder,
    amount,
    instrumentId,
    reference,
    requestedAt,
    executeBefore,
    holdingCids,
    choiceContext,
  };
}

function readPreapprovalCreate(args: unknown): CantonTokenCommand | null {
  if (!isRecord(args) || !hasKeys(args, ['operator', 'receiver', 'instrumentAdmin', 'instrumentAllowances'])) {
    return null;
  }
  const { operator, receiver, instrumentAdmin } = args;
  const allowances = args['instrumentAllowances'];
  if (
    !isPartyId(operator) ||
    !isPartyId(receiver) ||
    !isPartyId(instrumentAdmin) ||
    !Array.isArray(allowances) ||
    allowances.length > MAX_PREAPPROVAL_INSTRUMENTS
  ) {
    return null;
  }
  const instrumentIds: string[] = [];
  for (const allowance of allowances as unknown[]) {
    if (!isRecord(allowance) || !hasKeys(allowance, ['id'])) return null;
    const id = allowance['id'];
    if (!isIdentifier(id) || instrumentIds.includes(id)) return null;
    instrumentIds.push(id);
  }
  return { action: 'preapproval.create', operator, receiver, instrumentAdmin, instrumentIds };
}

/** `{ extraArgs }` and nothing else: the registry's choice context, or null. */
function onlyExtraArgs(argument: unknown): CantonChoiceContextValues | null {
  return isRecord(argument) && hasKeys(argument, ['extraArgs']) ? readExtraArgs(argument['extraArgs']) : null;
}

/**
 * Splice `ExtraArgs`: the registry's choice context and metadata, `{ context: { values }, meta: { values } }`, with
 * empty metadata. Returns a copy of the choice context's values (signed, so an approval shows them), or null.
 */
function readExtraArgs(value: unknown): CantonChoiceContextValues | null {
  if (!isRecord(value) || !hasKeys(value, ['context', 'meta'])) return null;
  const { context, meta } = value;
  if (!isRecord(context) || !hasKeys(context, ['values']) || !isEmptyMeta(meta)) return null;
  // Read once, then a JSON copy: a later change to (or a getter on) the command cannot change what was read. A value
  // JSON cannot hold (a cycle, a BigInt) throws, which the reader answers as null.
  const values = context['values'];
  if (!isRecord(values)) return null;
  const copy: unknown = JSON.parse(JSON.stringify(values));
  return isRecord(copy) ? copy : null;
}

/** Token-standard `Metadata` with no values (`ExtraArgs.meta`, a burn's metadata): nothing a wallet must copy. */
function isEmptyMeta(value: unknown): boolean {
  return isRecord(value) && hasKeys(value, ['values']) && isRecord(value['values']) && hasKeys(value['values'], []);
}

/**
 * Token-standard `Metadata` an allocation signs (its settlement's, its legs', its own): `{ values }` with at most
 * {@link MAX_TOKEN_LIST_LENGTH} own entries, each key an identifier and each value bounded text that may be empty.
 * Returns a copy, read once, or null.
 */
function readMeta(value: unknown): CantonTokenMetadata | null {
  if (!isRecord(value) || !hasKeys(value, ['values'])) return null;
  const values = value['values'];
  if (!isRecord(values)) return null;
  const keys = Object.keys(values);
  if (keys.length > MAX_TOKEN_LIST_LENGTH) return null;
  const entries: [string, string][] = [];
  for (const key of keys) {
    const text = values[key];
    if (!isIdentifier(key) || !isText(text, MAX_TEXT_LENGTH, true)) return null;
    entries.push([key, text]);
  }
  // `fromEntries` defines each key as its own, so a `__proto__` key is kept, never dropped.
  return Object.fromEntries(entries);
}

/**
 * A transfer's metadata: `{}` or exactly the memo under {@link TRANSFER_REASON_META_KEY}. Any other key (such as a
 * forged `splice.lfdecentralizedtrust.org/tx-kind`) or an unbounded memo is refused.
 */
function readTransferMeta(value: unknown): Readonly<Record<string, string>> | null {
  if (!isRecord(value) || !hasKeys(value, ['values'])) return null;
  const values = value['values'];
  if (!isRecord(values)) return null;
  const keys = Object.keys(values);
  if (keys.length === 0) return {};
  const memo = values[TRANSFER_REASON_META_KEY];
  return keys.length === 1 && keys[0] === TRANSFER_REASON_META_KEY && isText(memo, MAX_TRANSFER_MEMO_LENGTH, true)
    ? { [TRANSFER_REASON_META_KEY]: memo }
    : null;
}

function readInstrumentId(value: unknown): CantonInstrumentId | null {
  if (!isRecord(value) || !hasKeys(value, ['admin', 'id'])) return null;
  const { admin, id } = value;
  return isPartyId(admin) && isIdentifier(id) ? { admin, id } : null;
}

/** A V2 `Account`: `owner` required here (an approval must name whose holdings move), `provider` optional. */
function readAccount(value: unknown): CantonTokenAccount | null {
  if (!isRecord(value) || !hasKeys(value, ['owner', 'id'], ['provider'])) return null;
  const { owner, id } = value;
  const provider = readOptional(value['provider'], isPartyId);
  return isPartyId(owner) && provider !== undefined && (id === '' || isIdentifier(id)) ? { owner, provider, id } : null;
}

/** A non-empty list of contract IDs. */
function readContractIds(value: unknown): readonly string[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  for (const cid of value as unknown[]) if (!isContractId(cid)) return null;
  return [...(value as string[])];
}

/** A non-empty, bounded list of distinct party IDs (V2 `actors`, a V2 settlement's `executors`). */
function readParties(value: unknown): readonly string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_TOKEN_LIST_LENGTH) return null;
  const parties: string[] = [];
  for (const party of value as unknown[]) {
    if (!isPartyId(party) || parties.includes(party)) return null;
    parties.push(party);
  }
  return parties;
}

/** A Daml `Optional`: null when absent or null, the value when `check` accepts it, undefined (refused) otherwise. */
function readOptional<T>(value: unknown, check: (value: unknown) => value is T): T | null | undefined {
  if (value === undefined || value === null) return null;
  return check(value) ? value : undefined;
}

/**
 * A V2 `nextIterationFunding`: amounts by instrument ID, bounded, each zero or more (the standard's `0.0` reserves
 * nothing for an instrument the authorizer expects to receive; `{}` reserves nothing at all).
 */
function isFunding(value: unknown): value is Readonly<Record<string, string>> {
  if (!isRecord(value)) return false;
  const entries = Object.entries(value);
  return (
    entries.length <= MAX_TOKEN_LIST_LENGTH &&
    entries.every(([id, amount]) => {
      const numeric = typeof amount === 'string' ? parseNumeric(amount) : null;
      return isIdentifier(id) && numeric !== null && numeric.units >= 0n;
    })
  );
}

/** A positive Daml `Numeric 10` (`parseNumeric`: up to 10 decimals, 28 integer digits). */
function isAmount(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const numeric = parseNumeric(value);
  return numeric !== null && numeric.units > 0n;
}

/** An ISO 8601 time with a real calendar date and clock time (`Date.parse` alone turns February 30 into March 2). */
function isTime(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_TIME_PATTERN.test(value) || !Number.isFinite(Date.parse(value))) return false;
  const [year, month, day, hour, minute] = [0, 5, 8, 11, 14].map((at) => Number(value.slice(at, at + (at ? 2 : 4))));
  const date = new Date(Date.UTC(year as number, (month as number) - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === (month as number) - 1 &&
    date.getUTCDate() === day &&
    (hour as number) < 24 &&
    (minute as number) < 60 &&
    (value.length < 19 || value[16] !== ':' || Number(value.slice(17, 19)) < 60)
  );
}

/**
 * Whether `value` holds a character an approval cannot show as it is signed: controls, line and paragraph separators,
 * invisible format and other default-ignorable characters, lone surrogates, private-use and unassigned code points,
 * and blank-glyph fillers.
 */
export function hasInvisibleCharacters(value: string): boolean {
  return INVISIBLE_CHARACTER.test(value);
}

/**
 * Bounded text an approval shows exactly as it is signed: no hidden characters, and in Unicode NFC, so a decomposed `É`
 * (`E` + U+0301) never reads as the composed one. Non-empty unless `allowEmpty`.
 */
function isText(value: unknown, max = MAX_TEXT_LENGTH, allowEmpty = false): value is string {
  return (
    typeof value === 'string' &&
    (allowEmpty || value.length > 0) &&
    value.length <= max &&
    !hasInvisibleCharacters(value) &&
    value.normalize('NFC') === value
  );
}

/**
 * A bounded identifier with no hidden characters, whose only whitespace is a single ASCII space between other
 * characters, so `TOKEN A` and `TOKEN  A` (or a padded ID) never read the same in an approval.
 */
function isIdentifier(value: unknown): value is string {
  return isText(value) && !/[^\S ]|^ | $| {2}/u.test(value);
}

/**
 * A party ID by {@link parsePartyId} (a Daml-LF Party of at most 255 characters with exactly one `::`), whose namespace
 * is a key fingerprint's lowercase hex. A hint may hold ASCII spaces, as managed onboarding allocates them.
 */
function isPartyId(value: unknown): value is string {
  if (!isText(value)) return false;
  const parsed = parsePartyId(value);
  return parsed !== null && NAMESPACE_PATTERN.test(parsed.namespace);
}

function isContractId(value: unknown): value is string {
  return typeof value === 'string' && isDamlContractId(value);
}

/** Every key of `required` present, and no key outside `required` and `optional`. */
function hasKeys(
  value: Record<string, unknown>,
  required: readonly string[],
  optional: readonly string[] = []
): boolean {
  return (
    required.every((key) => Object.prototype.hasOwnProperty.call(value, key)) &&
    Object.keys(value).every((key) => required.includes(key) || optional.includes(key))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ---- The DA Utility Registry (CNTN) builders ----

/**
 * The registry's choice context for one choice, as its off-ledger API answers it (the token standard's
 * `ChoiceContext`): the values the choice's `extraArgs.context` carries and the contracts the submission discloses.
 * Pass the registry's JSON answer as it is; its disclosed contracts' `debug*`, `createdAt` and `domainId` fields are
 * dropped.
 */
export interface CantonRegistryChoiceContext {
  readonly choiceContextData: {
    /** Absent when the choice needs no context values. */
    readonly values?: CantonChoiceContextValues;
  };
  readonly disclosedContracts: readonly CantonDisclosedContract[];
}

/**
 * What {@link buildCntnRegistryCommand} builds, by `type` (a CNTN token action). `partyId` is the party the command
 * acts as: the transfer's sender, the burn's holder, the preapproval's receiver or withdrawing actor. A choice that
 * takes the registry's context needs `choiceContext`; the others take none. `requestedAt` is the caller's: the
 * builder reads no clock.
 */
export type BuildCntnRegistryCommandOptions =
  | {
      readonly type: 'transfer';
      readonly partyId: string;
      /** The registry's transfer factory. */
      readonly factoryId: string;
      readonly expectedAdmin: string;
      readonly receiver: string;
      /** Decimal, as the ledger reads it (at most 10 places). */
      readonly amount: string;
      readonly instrumentId: CantonInstrumentId;
      readonly inputHoldingCids: readonly string[];
      readonly requestedAt: Date;
      readonly executeBefore: Date;
      /** The transfer's reason, shown to the receiver. */
      readonly memo?: string;
      readonly choiceContext: CantonRegistryChoiceContext;
    }
  | {
      readonly type: 'transfer.accept' | 'transfer.reject' | 'transfer.withdraw' | 'mintOffer.accept';
      /** The transfer instruction or mint offer. */
      readonly contractId: string;
      readonly choiceContext: CantonRegistryChoiceContext;
    }
  | { readonly type: 'mintOffer.reject'; readonly contractId: string; readonly reason: string }
  | {
      readonly type: 'burn.request';
      readonly partyId: string;
      /** The registry's allocation factory. */
      readonly factoryId: string;
      readonly expectedAdmin: string;
      readonly amount: string;
      readonly instrumentId: CantonInstrumentId;
      readonly holdingCids: readonly string[];
      /** No personal data: DA's operator and the registrar see it. */
      readonly reference: string;
      readonly requestedAt: Date;
      readonly executeBefore: Date;
      readonly choiceContext: CantonRegistryChoiceContext;
    }
  | { readonly type: 'burn.cancel'; readonly contractId: string }
  | {
      readonly type: 'preapproval.create';
      readonly partyId: string;
      /** DA's operator party, the preapproval's observer. */
      readonly operator: string;
      readonly instrumentAdmin: string;
      /** At most 10; empty: every instrument of the admin. */
      readonly instrumentIds: readonly string[];
    }
  | { readonly type: 'preapproval.remove'; readonly partyId: string; readonly contractId: string };

/** {@link buildCntnRegistryCommand}'s answer: a one-command submission, with the registry's disclosed contracts. */
export interface CntnRegistrySubmission {
  readonly commands: readonly [CantonLedgerCommand];
  /** Present when the choice takes the registry's context. */
  readonly disclosedContracts?: readonly CantonDisclosedContract[];
}

const MAX_DISCLOSED_CONTRACTS = 100;
const MAX_CREATED_EVENT_BLOB_LENGTH = 1_048_576;
const MAX_TOTAL_CREATED_EVENT_BLOB_LENGTH = 2_097_152;

/**
 * Builds the one command of a CNTN token action, key for key as `@fairmint/canton-node-sdk` 0.0.301's wallet builders
 * write it, so the JSON is byte-identical. Pure: the caller fetches the registry's choice context and passes the
 * time (`requestedAt`) itself; the builder reads nothing else. Every command built is read back with
 * {@link parseCantonTokenCommand} first: a malformed option, or a command that reader would refuse (another party
 * format, an amount with more than 10 places, a burn reference with personal data), is `INVALID_INPUT`, and the message
 * never echoes the input.
 */
export function buildCntnRegistryCommand(options: BuildCntnRegistryCommandOptions): CntnRegistrySubmission {
  if (!isRecord(options)) throw invalidInput('buildCntnRegistryCommand takes { type, ... }');
  try {
    // One read of every option: a getter that answers differently on a second read changes nothing built or said.
    const snapshot = { ...options };
    const { command, context } = buildCommand(snapshot);
    const read = parseCantonTokenCommand(command);
    if (read === null || read.action !== snapshot.type || !actsAs(read, snapshot)) {
      // Never the caller's action: only one the reader accepted is named.
      throw invalidInput(
        read === null
          ? 'the options do not make a command the token reader accepts'
          : `the ${read.action} options do not make a command the token reader accepts`
      );
    }
    return context === undefined
      ? { commands: [command] }
      : { commands: [command], disclosedContracts: disclosed(context.disclosedContracts) };
  } catch (error) {
    // Only the builder's own refusals pass through: an error the caller's code threw (a getter, `toJSON`), even a
    // `CantonProtocolError`, is never echoed.
    if (isCantonProtocolError(error) && Object.prototype.hasOwnProperty.call(error, BUILDER_REFUSAL)) throw error;
    // A throwing getter, a value JSON cannot carry: never echoed.
    throw new CantonProtocolError('INVALID_INPUT', 'the options are malformed', { cause: error });
  }
}

function buildCommand(options: BuildCntnRegistryCommandOptions): {
  command: CantonLedgerCommand;
  context?: CantonRegistryChoiceContext;
} {
  switch (options.type) {
    case 'transfer': {
      const { choiceContext: context } = options;
      return {
        context,
        command: exercise(TRANSFER_FACTORY_INTERFACE, options.factoryId, 'TransferFactory_Transfer', {
          expectedAdmin: options.expectedAdmin,
          transfer: {
            sender: options.partyId,
            receiver: options.receiver,
            amount: options.amount,
            instrumentId: instrument(options.instrumentId),
            requestedAt: iso(options.requestedAt),
            executeBefore: iso(options.executeBefore),
            inputHoldingCids: [...options.inputHoldingCids],
            meta: { values: options.memo === undefined ? {} : { [TRANSFER_REASON_META_KEY]: options.memo } },
          },
          extraArgs: extraArgs(context),
        }),
      };
    }
    case 'transfer.accept':
    case 'transfer.reject':
    case 'transfer.withdraw': {
      const verb = options.type.slice('transfer.'.length);
      return {
        context: options.choiceContext,
        command: exercise(
          TRANSFER_INSTRUCTION_INTERFACE,
          options.contractId,
          `TransferInstruction_${verb.charAt(0).toUpperCase()}${verb.slice(1)}`,
          { extraArgs: extraArgs(options.choiceContext) }
        ),
      };
    }
    case 'mintOffer.accept':
      return {
        context: options.choiceContext,
        command: exercise(DA_MINT_OFFER_TEMPLATE, options.contractId, 'MintOffer_Accept', {
          extraArgs: extraArgs(options.choiceContext),
        }),
      };
    case 'mintOffer.reject':
      return {
        command: exercise(DA_MINT_OFFER_TEMPLATE, options.contractId, 'MintOffer_Reject', {
          reason: options.reason,
          extraArgs: null,
        }),
      };
    case 'burn.request': {
      const { choiceContext: context } = options;
      return {
        context,
        command: exercise(DA_ALLOCATION_FACTORY_TEMPLATE, options.factoryId, 'AllocationFactory_RequestBurn', {
          expectedAdmin: options.expectedAdmin,
          burn: {
            instrumentId: instrument(options.instrumentId),
            amount: options.amount,
            holder: options.partyId,
            reference: options.reference,
            requestedAt: iso(options.requestedAt),
            executeBefore: iso(options.executeBefore),
            meta: { values: {} },
          },
          holdingCids: [...options.holdingCids],
          extraArgs: extraArgs(context),
        }),
      };
    }
    case 'burn.cancel':
      return {
        command: exercise(DA_BURN_REQUEST_TEMPLATE, options.contractId, 'BurnRequest_Cancel', { extraArgs: null }),
      };
    case 'preapproval.create':
      if (!Array.isArray(options.instrumentIds))
        throw invalidInput("preapproval.create's instrumentIds must be a list");
      return {
        command: {
          CreateCommand: {
            templateId: DA_TRANSFER_PREAPPROVAL_TEMPLATE,
            createArguments: {
              operator: options.operator,
              receiver: options.partyId,
              instrumentAdmin: options.instrumentAdmin,
              instrumentAllowances: options.instrumentIds.map((id: string) => ({ id })),
            },
          },
        },
      };
    case 'preapproval.remove':
      return {
        command: exercise(DA_TRANSFER_PREAPPROVAL_TEMPLATE, options.contractId, 'TransferPreapproval_Withdraw', {
          actor: options.partyId,
        }),
      };
    default:
      throw invalidInput('type must be a CNTN token action', 'type');
  }
}

function exercise(
  templateId: string,
  contractId: string,
  choice: string,
  choiceArgument: Readonly<Record<string, unknown>>
): CantonLedgerCommand {
  return { ExerciseCommand: { templateId, contractId, choice, choiceArgument } };
}

/** Splice `ExtraArgs`: the registry's context values, as plain JSON, and empty metadata. */
function extraArgs(context: CantonRegistryChoiceContext): Record<string, unknown> {
  const data: unknown = isRecord(context) ? context.choiceContextData : undefined;
  // A missing `values` is no values, as node-sdk 0.0.301 reads the registry's answer (`values ?? {}`).
  const raw: unknown = isRecord(data) ? (data['values'] ?? {}) : undefined;
  if (!isRecord(raw)) {
    throw invalidInput(
      "choiceContext must be the registry's { choiceContextData: { values }, disclosedContracts }",
      'choiceContext'
    );
  }
  // A JSON copy: what is signed is plain data the caller can no longer change.
  const values = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  return { context: { values }, meta: { values: {} } };
}

function instrument(value: CantonInstrumentId): CantonInstrumentId {
  if (!isRecord(value)) throw invalidInput('instrumentId must be { admin, id }', 'instrumentId');
  return { admin: value.admin, id: value.id };
}

function iso(value: Date): string {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw invalidInput('requestedAt and executeBefore must be valid Dates');
  }
  return value.toISOString();
}

/**
 * The registry's disclosed contracts, checked (a contract ID and a bounded blob each; no other keys but the registry's
 * `debug*`, `createdAt` and `domainId` fields, which are dropped), in the Ledger API's key order.
 */
function disclosed(value: unknown): readonly CantonDisclosedContract[] {
  const refused = (): CantonProtocolError =>
    invalidInput(
      "choiceContext.disclosedContracts must be the registry's disclosed contracts",
      'choiceContext.disclosedContracts'
    );
  if (!Array.isArray(value) || value.length > MAX_DISCLOSED_CONTRACTS) throw refused();
  let total = 0;
  return (value as unknown[]).map((item) => {
    if (
      !isRecord(item) ||
      !hasKeys(
        item,
        ['contractId', 'createdEventBlob'],
        ['templateId', 'synchronizerId', 'createdAt', 'domainId', 'debugPackageName', 'debugPayload', 'debugCreatedAt']
      )
    ) {
      throw refused();
    }
    const { templateId, contractId, createdEventBlob: blob, synchronizerId } = item;
    total += typeof blob === 'string' ? blob.length : 0;
    if (
      typeof blob !== 'string' ||
      blob.length === 0 ||
      blob.length > MAX_CREATED_EVENT_BLOB_LENGTH ||
      total > MAX_TOTAL_CREATED_EVENT_BLOB_LENGTH ||
      !isContractId(contractId) ||
      (templateId !== undefined && (typeof templateId !== 'string' || parseTemplateId(templateId) === null)) ||
      (synchronizerId !== undefined && !isIdentifier(synchronizerId))
    ) {
      throw refused();
    }
    return {
      ...(templateId !== undefined ? { templateId } : {}),
      contractId,
      createdEventBlob: blob,
      ...(synchronizerId !== undefined ? { synchronizerId } : {}),
    };
  });
}

/** The command acts as exactly the options' party and carries exactly what was asked (the reader normalizes nothing). */
function actsAs(read: CantonTokenCommand, options: BuildCntnRegistryCommandOptions): boolean {
  switch (read.action) {
    case 'transfer':
      return options.type === 'transfer' && read.sender === options.partyId && read.memo === options.memo;
    case 'burn.request':
      return options.type === 'burn.request' && read.holder === options.partyId;
    case 'preapproval.create':
      return options.type === 'preapproval.create' && read.receiver === options.partyId;
    case 'preapproval.remove':
      return options.type === 'preapproval.remove' && read.actor === options.partyId;
    default:
      return true;
  }
}
