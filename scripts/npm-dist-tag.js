const semver = require('semver');

const chooseNpmDistTag = (version, currentLatestVersion) => {
  if (semver.prerelease(version)) {
    return 'next';
  }

  if (semver.gt(version, currentLatestVersion)) {
    return 'latest';
  }

  return `release-${semver.major(version)}.${semver.minor(version)}`;
};

if (require.main === module) {
  const [version, currentLatestVersion] = process.argv.slice(2);

  process.stdout.write(chooseNpmDistTag(version, currentLatestVersion));
}

module.exports = { chooseNpmDistTag };
