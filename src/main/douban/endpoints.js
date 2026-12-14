'use strict';

const { URLS } = require('../util/constants');
const { CODES, AppError } = require('../util/errors');

const CITY_UID_RE = /^[a-z0-9_-]{2,32}$/i;
const SUBJECT_ID_RE = /^\d{4,15}$/;

function assertCityUid(uid) {
  if (typeof uid !== 'string' || !CITY_UID_RE.test(uid)) {
    throw new AppError(CODES.INVALID_ARGUMENT, '城市标识不合法', { detail: { cityUid: uid } });
  }
  return uid;
}

function assertSubjectId(id) {
  const s = String(id ?? '');
  if (!SUBJECT_ID_RE.test(s)) {
    throw new AppError(CODES.INVALID_ARGUMENT, '影片 id 不合法', { detail: { id } });
  }
  return s;
}

module.exports = {
  nowPlayingUrl: (cityUid) => URLS.nowPlaying(assertCityUid(cityUid)),
  subjectUrl: (id) => URLS.subject(assertSubjectId(id)),
  subjectAbstractUrl: (id) => URLS.subjectAbstract(assertSubjectId(id)),
  searchSubjectsUrl: (params) => URLS.searchSubjects(params),
  subjectWebUrl: (id) => URLS.subject(assertSubjectId(id)),
  challengePostUrl: () => URLS.challengePost,
  assertCityUid,
  assertSubjectId,
};
