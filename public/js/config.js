// Settings for whoever hosts this copy of MusicStand.
//
// GOOGLE_CLIENT_ID: an OAuth "Web application" client ID from Google Cloud
// (APIs & Services › Credentials), with this site's address listed under
// "Authorised JavaScript origins" and "Authorised redirect URIs", and the
// Google Drive API turned on. Leave it empty to hide the Google Drive option.
export const GOOGLE_CLIENT_ID = '513175415742-jr5gekn5t72trsg3nttct40n2042np1c.apps.googleusercontent.com';

// GOOGLE_API_KEY / GOOGLE_APP_ID: for "Import from Google Drive" (the Google file
// picker). The key is a browser API key limited to this site and the Google Picker
// API; the app ID is the Google Cloud project number (the digits at the start of
// the client ID). Leave the key empty to hide the option.
export const GOOGLE_API_KEY = 'AIzaSyC4f62TQw8xzOB4pxjm7Apn4nrvSCf8bCs';
export const GOOGLE_APP_ID = '513175415742';

// The family MusicStand server (accounts that can't use Google, e.g. school
// accounts). Filled in on the sign-in screen and in "Copy Music Between Accounts".
export const DEFAULT_SERVER = 'https://sync.flippinlost.com';
// Addresses where the app is served as plain files with no server behind it.
export const STATIC_HOSTS = ['www.flippinlost.com', 'flippinlost.com'];

// Only change these for testing.
export const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
export const DRIVE_API = 'https://www.googleapis.com/drive/v3';
export const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
export const PICKER_SCRIPT = 'https://apis.google.com/js/api.js';
