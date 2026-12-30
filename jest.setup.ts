// Global test setup (jest-expo preset). AsyncStorage has no native module under Jest; use its official mock.
jest.mock('@react-native-async-storage/async-storage', () => require('@react-native-async-storage/async-storage/jest/async-storage-mock'));
