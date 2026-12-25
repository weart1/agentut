Pod::Spec.new do |s|
  s.name = 'PhoneCare'
  s.version = '1.0.0'
  s.summary = 'Sizes and picture hashes for the cleaning helper of Agentut'
  s.author = 'Digital Demons LLC'
  s.homepage = 'https://agentut.example'
  s.license = 'Proprietary'
  s.platforms = { :ios => '16.4' }
  s.source = { :git => '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
end
