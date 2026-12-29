// Which Firebase project checks the email and password (see "Login" in the README).
// Neither of these is a secret: they only say which project to ask, and the
// project's own rules decide who may read what. Left empty, there's no login, and
// each device is connected with a GitHub token instead.
export const LOGIN = {
  key: 'AIzaSyBqjLyPRqQu7HV69d51snZzye5bUxUSWis', // "apiKey" in the project's web app settings
  project: 'life-manager-fac2f', // "projectId"
};
