export interface StudentSessionItem {
  id: string;
  candidateCode: string;
  seatRow: number;
  seatCol: number;
  seatPin?: string;
  status: string;
  trustScore: number;
  officialScore?: number;
  earlyCheckInMinutes?: number;
  lateLockMinutes?: number;
  enableEarlyEntryLimit?: boolean;
  openEntryAt?: string | null;
  isGateOpen?: boolean;
  session: {
    id: string;
    code: string;
    title: string;
    subjectName?: string;
    roomName: string;
    startTime: string;
    endTime: string;
    durationMinutes: number;
    status: string;
    gradingStatus?: string;
  };
  isEnded: boolean;
  isUpcoming: boolean;
  isHappening: boolean;
  countdownSeconds: number;
}
