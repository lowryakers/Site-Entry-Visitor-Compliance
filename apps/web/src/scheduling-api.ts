// The booking pages' and the staff Schedule's calls (decision 0047): their own
// module, so the visitor check-in's first download does not carry them.
import type {
  BookingPage,
  BookRequest,
  BookResult,
  DetailsUpdate,
  DetailsView,
  ManageView,
  ScheduleAction,
  ScheduleDay,
  ScheduleSettings,
  ScheduleSettingsUpdate,
  SlotDays,
  BookingUploadRequest,
  UploadTicket,
} from '@app/shared';
import { call, send } from './api.ts';

const enc = encodeURIComponent;
const bookPage = (token: string) => `/api/book/${enc(token)}`;
const manage = (token: string) => `/api/bookings/manage/${enc(token)}`;
const details = (token: string) => `/api/bookings/details/${enc(token)}`;

export const schedulingApi = {
  bookingPage: (token: string) => call<BookingPage>('GET', bookPage(token)),
  bookingSlots: (token: string, kind: string) =>
    call<SlotDays>('GET', `${bookPage(token)}/slots?kind=${enc(kind)}`),
  book: (token: string, request: BookRequest) =>
    call<BookResult>('POST', `${bookPage(token)}/bookings`, request),
  manageBooking: (token: string) => call<ManageView>('GET', manage(token)),
  manageSlots: (token: string) => call<SlotDays>('GET', `${manage(token)}/slots`),
  rescheduleBooking: (token: string, startsAt: string) =>
    call<ManageView>('POST', `${manage(token)}/reschedule`, { startsAt }),
  cancelBooking: (token: string) => call<ManageView>('POST', `${manage(token)}/cancel`, {}),
  bookingDetails: (token: string) => call<DetailsView>('GET', details(token)),
  saveBookingDetails: (token: string, update: DetailsUpdate) =>
    call<DetailsView>('PUT', details(token), update),
  uploadBillOfLading: (token: string, file: Blob) =>
    send<DetailsView>('POST', `${details(token)}/bol`, { file }),
  // A bill of lading straight to the private file store (decision 0058).
  bolUpload: (token: string, request: BookingUploadRequest) =>
    call<UploadTicket>('POST', `${details(token)}/bol/uploads`, request),
  bolUploadRetry: (token: string, uploadId: string) =>
    call<UploadTicket>('POST', `${details(token)}/bol/uploads/retry`, { uploadId }),
  attachBillOfLading: (token: string, uploadId: string) =>
    call<DetailsView>('POST', `${details(token)}/bol`, { uploadId }),
  schedule: (date?: string) =>
    call<ScheduleDay>('GET', `/api/staff/schedule${date ? `?date=${enc(date)}` : ''}`),
  scheduleAction: (id: string, action: ScheduleAction) =>
    call<{ ok: true }>('POST', `/api/staff/schedule/${enc(id)}/${action}`, {}),
  setBookingDoor: (id: string, door: number | null) =>
    call<{ ok: true }>('PUT', `/api/staff/schedule/${enc(id)}/door`, { door }),
  scheduleSettings: () => call<ScheduleSettings>('GET', '/api/staff/schedule/settings'),
  saveScheduleSettings: (update: ScheduleSettingsUpdate) =>
    call<ScheduleSettings>('PUT', '/api/staff/schedule/settings', update),
  newBookingLink: () => call<ScheduleSettings>('POST', '/api/staff/schedule/settings/new-link', {}),
};
