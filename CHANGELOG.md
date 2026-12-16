# Changelog

## [1.8.0](https://github.com/Artmann/pull-panda-desktop/compare/v1.7.0...v1.8.0) (2026-12-16)


### Features

* calmer welcome screen and a tidier look across the app ([#112](https://github.com/Artmann/pull-panda-desktop/issues/112)) ([3f3fb44](https://github.com/Artmann/pull-panda-desktop/commit/3f3fb44338d7ed0708c458d223094b8b8ba5364e))
* give the welcome screen more color and personality ([#110](https://github.com/Artmann/pull-panda-desktop/issues/110)) ([314dced](https://github.com/Artmann/pull-panda-desktop/commit/314dcedeac7c57b466cd28bfe676a39cb2bb38ef))
* show sync errors and rate-limit pauses in the footer ([cacf805](https://github.com/Artmann/pull-panda-desktop/commit/cacf805d6f11b3fe24f98908406082a164b556c6))
* show when pull requests last synced in the footer ([53eb3f9](https://github.com/Artmann/pull-panda-desktop/commit/53eb3f9506deefbbcd1db6d4681bc2c14b8d903f))


### Bug Fixes

* add the first inline comment straight away while the review starts ([0fe964c](https://github.com/Artmann/pull-panda-desktop/commit/0fe964cca1dabe894ddae2bb4d5d57ab061d913d))
* allow only one running instance of the app ([8ddc1af](https://github.com/Artmann/pull-panda-desktop/commit/8ddc1af15b7facaa47be27ec981f36e044d97e6c))
* clear pending inline comments when a review is cancelled ([3b2e181](https://github.com/Artmann/pull-panda-desktop/commit/3b2e1810a733c34cead822d39b84abd1d9262ac4))
* count requests made from the UI against the shared GitHub budget ([be1f140](https://github.com/Artmann/pull-panda-desktop/commit/be1f140569b848571fe983597b3d5598792efd74))
* give dev builds their own userData folder ([fc5c8ea](https://github.com/Artmann/pull-panda-desktop/commit/fc5c8ea7bc8d51f22e2033f32e61a7dc2480eece))
* handle startup, process and API request errors ([a2d1c95](https://github.com/Artmann/pull-panda-desktop/commit/a2d1c958b6d7256443f532ecf417c028d0989d5c))
* ignore superseded check runs in the sidebar check status ([bd63c4a](https://github.com/Artmann/pull-panda-desktop/commit/bd63c4a36bb017fe93a8978032b26f96654880d1))
* keep changes that are still saving when a sync arrives ([690c010](https://github.com/Artmann/pull-panda-desktop/commit/690c01060065eb096a2c7142f302b7998b02c808))
* keep collapsed files and diff layouts when scrolling the files tab ([fa9013c](https://github.com/Artmann/pull-panda-desktop/commit/fa9013c6bb90f03426fcf7d4ba6b1544ab8daf94))
* keep hydrated pull requests when one node in a batch fails ([698927f](https://github.com/Artmann/pull-panda-desktop/commit/698927ff8642ca1d26aad61e137f4a6c888057e2))
* keep requested reviewers when refreshing them after a change fails ([fb6b329](https://github.com/Artmann/pull-panda-desktop/commit/fb6b3297f5009e5169ba2c2012cc28d4767ed80e))
* keep sidebar update times current ([3724bf8](https://github.com/Artmann/pull-panda-desktop/commit/3724bf8a1c3dedf22b25b734a5fdf985fb8bf4a9))
* keep the chosen merge method when merge options refresh ([728fbb8](https://github.com/Artmann/pull-panda-desktop/commit/728fbb897e1022865d49bcf7386e9251dc9d2eb0))
* keep the GitHub token out of the clone URL ([b9d325a](https://github.com/Artmann/pull-panda-desktop/commit/b9d325a7b367fa95aa9da1bed89fe70bdbc6d158))
* keep the GitHub token out of the renderer and lock down the window ([82ca238](https://github.com/Artmann/pull-panda-desktop/commit/82ca238dcd1b4aaac3b31b0f53b6ae6126f4fbd6))
* keep the pending review when submitting inline comments fails ([9a0edb4](https://github.com/Artmann/pull-panda-desktop/commit/9a0edb44564acac4bef1444f1cbf683c8744491d))
* keep waiting for sign-in when the browser fails to open ([5aa1897](https://github.com/Artmann/pull-panda-desktop/commit/5aa1897076f40fe60a3853fbe2036aec4c12e405))
* make the stored GitHub token readable by the owner only ([1f83121](https://github.com/Artmann/pull-panda-desktop/commit/1f8312167d65de40bec3c7d180eb32efa6f278e8))
* only delete a pull request when the pull request itself returns 404 ([d55b42a](https://github.com/Artmann/pull-panda-desktop/commit/d55b42a9937854433070a71062fc4e21ed4a8530))
* only open http, https and mailto links externally ([821de85](https://github.com/Artmann/pull-panda-desktop/commit/821de85481f66969baa696c9411b02a58d9afc02))
* only touch the changed fields when a pull request edit settles ([a3802b2](https://github.com/Artmann/pull-panda-desktop/commit/a3802b2059b174290cde1ca836498f2583649930))
* pause all GitHub traffic once on rate limits and retry server errors ([0145637](https://github.com/Artmann/pull-panda-desktop/commit/0145637e97920008f591a8ac884b63e3ed7b54c9))
* prune merged, closed and unrelated pull requests from the database ([65e1d45](https://github.com/Artmann/pull-panda-desktop/commit/65e1d4517b9940c3807afba8f4d183d86e9c0904))
* recover from page errors on navigation and show startup failures ([8a5fd9b](https://github.com/Artmann/pull-panda-desktop/commit/8a5fd9b43129ead0e1735ca2c1300561ebe63845))
* reload the full file after a new push instead of showing stale contents ([2fb69f4](https://github.com/Artmann/pull-panda-desktop/commit/2fb69f4a29c74fa2a87b02ac6bdb5f3a60beb4d7))
* require a per-launch secret for the local API ([0180c65](https://github.com/Artmann/pull-panda-desktop/commit/0180c655b46b775f3245fef8af81ee1f8b763513))
* reset pull request page state when switching pull requests ([87587d6](https://github.com/Artmann/pull-panda-desktop/commit/87587d6dba7bcf9041861028b9fef95b1e53c508))
* reset rate-limit pauses and sync failures between sign-ins ([2a21341](https://github.com/Artmann/pull-panda-desktop/commit/2a213416425b4554aa73fa0f05223f0cc26ebfd5))
* restrict the screenshot and navigate API routes ([fc8705b](https://github.com/Artmann/pull-panda-desktop/commit/fc8705b407ac9aad7b892a2822c5dafb0bf0f0bd))
* resync details when the pull request changed during a details sync ([562d4a0](https://github.com/Artmann/pull-panda-desktop/commit/562d4a084ca929385f834aeaac322f9a1dde2c21))
* reuse cached branch protection lookups that found none ([0a6128b](https://github.com/Artmann/pull-panda-desktop/commit/0a6128b2849f1b25927a5774f9141905a4f7fd3b))
* run each database unit of work in a transaction ([27b0aa5](https://github.com/Artmann/pull-panda-desktop/commit/27b0aa5e4650d8c541a3b42f5c190e4b2be2225b))
* sanitise HTML in pull request markdown ([df009fd](https://github.com/Artmann/pull-panda-desktop/commit/df009fd743dfa2155c24dfbdfa70bb2dc2d3cdf9))
* save list ETags only after the data is written ([7fda137](https://github.com/Artmann/pull-panda-desktop/commit/7fda1378554601c61e1dcc53150dd0a15d97adf8))
* save the database atomically and recover from a corrupt file ([dc2fefb](https://github.com/Artmann/pull-panda-desktop/commit/dc2fefb1ef3164c95ed9f5801631bc32d1816f04))
* send description edits and checkbox toggles in order ([061ebed](https://github.com/Artmann/pull-panda-desktop/commit/061ebedb18570af0ddf3bfc5bbd85bfc1ae10916))
* send quick reviewer changes in order without flicking back ([0abe31b](https://github.com/Artmann/pull-panda-desktop/commit/0abe31b9495b984f5ff8d9e1de9d9922e6595529))
* send the user back to sign-in when GitHub rejects the token ([6d3293f](https://github.com/Artmann/pull-panda-desktop/commit/6d3293fca3d7734fcba9d5cf14a1931c0ac86c01))
* show a loading state until the pull request list first syncs ([1f8e111](https://github.com/Artmann/pull-panda-desktop/commit/1f8e111761c74b1208475f025af3c41de48a95f5))
* show an error with retry when merge options fail to load ([dc8b6e5](https://github.com/Artmann/pull-panda-desktop/commit/dc8b6e5d0d30c8f1808f0d44fac12bf4dc306e5f))
* show posted comments once and keep the draft when posting fails ([8a14560](https://github.com/Artmann/pull-panda-desktop/commit/8a14560407edc756cc28c608c89366301756fe74))
* stop polling checks for merged, closed and long-unviewed pull requests ([70e9716](https://github.com/Artmann/pull-panda-desktop/commit/70e9716d98962c316395d207db7e5c606afb3fbe))
* stop re-inserting superseded check runs on every sync ([21e3992](https://github.com/Artmann/pull-panda-desktop/commit/21e3992fbac20f476454d50d2d3be3e89b593dcb))
* stop reporting a failed branch update when only the refresh failed ([a5d80b2](https://github.com/Artmann/pull-panda-desktop/commit/a5d80b257a7667ff8c633d0f671b302c5c4479e3))
* stop syncing and clear GitHub data on sign-out ([2d07601](https://github.com/Artmann/pull-panda-desktop/commit/2d07601f5e144c10ad85bd42becfbb08438fdd9b))
* tidy up scroll tracking, history buttons, check timers and request errors ([78c6885](https://github.com/Artmann/pull-panda-desktop/commit/78c68857f881c8d32405cc547749e546988fd72b))
* track unsaved database writes with a flag instead of the change counter ([ba9debe](https://github.com/Artmann/pull-panda-desktop/commit/ba9debee010977dff9939642bef6076ce1bc8ac5))
* undo every queued inline comment and honour cancels while a review starts ([a17ae21](https://github.com/Artmann/pull-panda-desktop/commit/a17ae21aa18265de70eb38c1b1354aa980a0a287))
* validate connected repository folders before using them ([ccd3ed8](https://github.com/Artmann/pull-panda-desktop/commit/ccd3ed8b549028804783c979c8ecd7dbcb818056))
* validate merge method and IPC arguments, keep the API window in sync ([352c514](https://github.com/Artmann/pull-panda-desktop/commit/352c514fab6f54fc37f98ddfe39b6fdc42303b32))


### Performance Improvements

* index comments by GitHub id and reactions by pull request ([c0f2f85](https://github.com/Artmann/pull-panda-desktop/commit/c0f2f85f47db148f177bc8e01b1410b63b2126b2))
* keep unchanged records when a sync delivers the same data ([3b79ea8](https://github.com/Artmann/pull-panda-desktop/commit/3b79ea8849ed46e93882f1ffe72dd9047d7657ef))
* mount pull request tabs on first visit ([1d2900d](https://github.com/Artmann/pull-panda-desktop/commit/1d2900df174c25414171a86eb5479a0c9d3a2c4c))
* read the GitHub token once and keep it in memory ([b5fa964](https://github.com/Artmann/pull-panda-desktop/commit/b5fa964815390615dcc6ae75661a59df09fc0bf5))
* send a synced pull request to the window as one update ([6d30917](https://github.com/Artmann/pull-panda-desktop/commit/6d30917898a44a76721add15c4fecf6a3e6163f0))
* skip command lookups while the palette is closed and share one clock for relative times ([b5f598e](https://github.com/Artmann/pull-panda-desktop/commit/b5f598e20f91e0e9b8ace663766e9c2369ff16db))

## [1.7.0](https://github.com/Artmann/pull-panda-desktop/compare/v1.6.0...v1.7.0) (2026-10-28)


### Features

* update the app in place from GitHub releases ([#108](https://github.com/Artmann/pull-panda-desktop/issues/108)) ([2728361](https://github.com/Artmann/pull-panda-desktop/commit/2728361ae0cca599d50b5bf1b7d26f3804ffc090))

## [1.6.0](https://github.com/Artmann/pull-panda-desktop/compare/v1.5.1...v1.6.0) (2026-10-24)


### Features

* add anonymous product analytics with PostHog ([#106](https://github.com/Artmann/pull-panda-desktop/issues/106)) ([0e79d8b](https://github.com/Artmann/pull-panda-desktop/commit/0e79d8b682f6ec8fbd62fb279f487cfd1adb3b5d))

## [1.5.1](https://github.com/Artmann/pull-panda-desktop/compare/v1.5.0...v1.5.1) (2026-10-24)


### Miscellaneous Chores

* release 1.5.1 ([da1538c](https://github.com/Artmann/pull-panda-desktop/commit/da1538c360416b99bf0b45432eaee6f6eef70c0b))

## [1.5.0](https://github.com/Artmann/pull-panda-desktop/compare/v1.4.0...v1.5.0) (2026-10-18)


### Features

* show the repository in the title bar when a pull request is open ([6bd1778](https://github.com/Artmann/pull-panda-desktop/commit/6bd1778f14485e16b18308e0335e069a75872ed3))

## [1.4.0](https://github.com/Artmann/pull-panda-desktop/compare/v1.3.0...v1.4.0) (2026-10-18)


### Features

* lighten Paper Panda cards and clean up merge status borders ([#99](https://github.com/Artmann/pull-panda-desktop/issues/99)) ([9b989c0](https://github.com/Artmann/pull-panda-desktop/commit/9b989c0e1081fed482fa6287b72dc80361b7257f))
* make task list checkboxes clickable ([#97](https://github.com/Artmann/pull-panda-desktop/issues/97)) ([a07e1c8](https://github.com/Artmann/pull-panda-desktop/commit/a07e1c829bf730e6f3cad0425348cbd9528ea08f))

## [1.3.0](https://github.com/Artmann/pull-panda-desktop/compare/v1.2.0...v1.3.0) (2026-10-18)


### Features

* release the sidebar redesign and merge improvements ([7c22028](https://github.com/Artmann/pull-panda-desktop/commit/7c220285aa6007f5d049ee8ba241425d8c26ad5a))

## [1.2.0](https://github.com/Artmann/pull-panda-desktop/compare/v1.1.0...v1.2.0) (2026-08-07)

### Features

- automate releases with release-please and full platform builds
  ([8483a0f](https://github.com/Artmann/pull-panda-desktop/commit/8483a0ff4ad5e0e9ff260d78d037725c4526c760))

### Miscellaneous Chores

- prepare first automated release
  ([72cc870](https://github.com/Artmann/pull-panda-desktop/commit/72cc870061c3c52358393691e59fa42797072610))
