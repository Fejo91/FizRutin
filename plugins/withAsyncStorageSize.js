const { withGradleProperties } = require('@expo/config-plugins');

const ASYNC_STORAGE_SIZE_KEY = 'AsyncStorage_db_size_in_MB';
const ASYNC_STORAGE_SIZE_MB = '50';

module.exports = function withAsyncStorageSize(config) {
  return withGradleProperties(config, (configWithProperties) => {
    const properties = configWithProperties.modResults;
    const existingIndex = properties.findIndex(
      (item) => item.type === 'property' && item.key === ASYNC_STORAGE_SIZE_KEY
    );
    const property = {
      type: 'property',
      key: ASYNC_STORAGE_SIZE_KEY,
      value: ASYNC_STORAGE_SIZE_MB,
    };

    if (existingIndex >= 0) {
      properties[existingIndex] = property;
    } else {
      properties.push({
        type: 'comment',
        value: 'FizRutin: nagyobb tartalék a többéves helyi adatokhoz',
      });
      properties.push(property);
    }

    return configWithProperties;
  });
};
