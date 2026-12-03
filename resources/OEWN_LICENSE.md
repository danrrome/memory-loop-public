# Open English WordNet 2025 attribution

The compact `oewn-2025.sqlite` database was generated from the official Open
English WordNet 2025 JSON release:

- Source: https://en-word.net/static/english-wordnet-2025-json.zip
- Release date: 2025-12-31
- Source archive SHA-256: `7d749f6e2c39e6970e4997839dcf6e42fd281f3c2fae0171d2192bae8cfa4b51`
- Transformation: only the lemma-to-sense mapping, pronunciations, definitions,
  examples, synonym members and part-of-speech labels used by Memory Loop were
  copied into SQLite. The wording of those source fields was not rewritten.

This resource is derived from Princeton WordNet under the WordNet License and
further developed under the Creative Commons Attribution 4.0 International
License. Attribution is given to both Princeton WordNet and the Open English
WordNet team.

Copyright (c) 2019-present, The Open English WordNet Team.

Open English WordNet license: https://creativecommons.org/licenses/by/4.0/

WordNet 3.1 Copyright 2011 by Princeton University. All rights reserved.

The underlying software and database are provided “as is”. Princeton University
makes no representations or warranties, express or implied, including merchantability,
fitness for a particular purpose or non-infringement. The name of Princeton
University or Princeton may not be used in advertising or publicity pertaining
to distribution of the software or database.

Official repository and complete license texts:
https://github.com/globalwordnet/english-wordnet/tree/2025-edition
