'use client';

import React from 'react';
import {
  ArrowCounterClockwise,
  ArrowDown as PhArrowDown,
  ArrowRight as PhArrowRight,
  ArrowSquareOut,
  ArrowUpRight as PhArrowUpRight,
  ArrowsClockwise,
  BellRinging,
  BookOpenText,
  Check as PhCheck,
  Clock as PhClock,
  CloudArrowDown,
  CloudArrowUp,
  Code,
  Compass as PhCompass,
  Copy as PhCopy,
  CreditCard as PhCreditCard,
  Database as PhDatabase,
  DownloadSimple,
  EnvelopeSimple,
  Eye as PhEye,
  EyeSlash,
  FileText as PhFileText,
  GithubLogo,
  GlobeHemisphereWest,
  HardDrives,
  Infinity as PhInfinity,
  Key,
  Lifebuoy,
  Lightning,
  Link as PhLink,
  List,
  LockSimple,
  MagnifyingGlass,
  MapPin as PhMapPin,
  MoonStars,
  PaperPlaneTilt,
  Play as PhPlay,
  Plus as PhPlus,
  Pulse,
  Robot,
  Scales,
  ShieldCheck as PhShieldCheck,
  ShieldWarning,
  SignOut,
  SlidersHorizontal as PhSlidersHorizontal,
  Sparkle,
  Stack,
  Sun as PhSun,
  Table,
  TerminalWindow,
  TextAa,
  Trash,
  UploadSimple,
  UserCheck as PhUserCheck,
  UserPlus as PhUserPlus,
  UsersThree,
  Warning,
  X as PhX,
  type IconProps,
} from '@phosphor-icons/react';

type UiIconProps = IconProps;

function duotone(Comp: React.ComponentType<IconProps>) {
  const Wrapped = ({ weight = 'duotone', ...props }: UiIconProps) => (
    <Comp weight={weight} {...props} />
  );
  Wrapped.displayName = Comp.displayName || Comp.name || 'UiIcon';
  return Wrapped;
}

export const Activity = duotone(Pulse);
export const AlertTriangle = duotone(Warning);
export const ArrowDown = duotone(PhArrowDown);
export const ArrowRight = duotone(PhArrowRight);
export const ArrowUpRight = duotone(PhArrowUpRight);
export const Bell = duotone(BellRinging);
export const BookOpen = duotone(BookOpenText);
export const Bot = duotone(Robot);
export const Check = duotone(PhCheck);
export const Clock = duotone(PhClock);
export const CloudDownload = duotone(CloudArrowDown);
export const CloudUpload = duotone(CloudArrowUp);
export const Code2 = duotone(Code);
export const Compass = duotone(PhCompass);
export const Copy = duotone(PhCopy);
export const CreditCard = duotone(PhCreditCard);
export const Database = duotone(PhDatabase);
export const Download = duotone(DownloadSimple);
export const ExternalLink = duotone(ArrowSquareOut);
export const Eye = duotone(PhEye);
export const EyeOff = duotone(EyeSlash);
export const FileText = duotone(PhFileText);
export const Github = duotone(GithubLogo);
export const Globe = duotone(GlobeHemisphereWest);
export const InfinityIcon = duotone(PhInfinity);
export { InfinityIcon as Infinity };
export const KeyRound = duotone(Key);
export const Layers = duotone(Stack);
export const LifeBuoy = duotone(Lifebuoy);
export const Link2 = duotone(PhLink);
export const Lock = duotone(LockSimple);
export const LogOut = duotone(SignOut);
export const Mail = duotone(EnvelopeSimple);
export const MapPin = duotone(PhMapPin);
export const Menu = duotone(List);
export const Moon = duotone(MoonStars);
export const Play = duotone(PhPlay);
export const Plus = duotone(PhPlus);
export const RefreshCw = duotone(ArrowsClockwise);
export const RotateCcw = duotone(ArrowCounterClockwise);
export const Scale = duotone(Scales);
export const Search = duotone(MagnifyingGlass);
export const Send = duotone(PaperPlaneTilt);
export const Server = duotone(HardDrives);
export const ShieldAlert = duotone(ShieldWarning);
export const ShieldCheck = duotone(PhShieldCheck);
export const SlidersHorizontal = duotone(PhSlidersHorizontal);
export const Sparkles = duotone(Sparkle);
export const Sun = duotone(PhSun);
export const Table2 = duotone(Table);
export const Terminal = duotone(TerminalWindow);
export const Trash2 = duotone(Trash);
export const Type = duotone(TextAa);
export const Upload = duotone(UploadSimple);
export const UserCheck = duotone(PhUserCheck);
export const UserPlus = duotone(PhUserPlus);
export const Users = duotone(UsersThree);
export const X = duotone(PhX);
export const Zap = duotone(Lightning);
