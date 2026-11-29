Pod::Spec.new do |s|
  s.name = 'QMusicNative'
  s.version = '0.4.43'
  s.summary = 'Q-music mobile platform services for iOS'
  s.homepage = 'https://github.com/Nshpiter/Q-music'
  s.license = { :type => 'Apache-2.0' }
  s.author = 'Nshpiter'
  s.source = { :git => 'https://github.com/Nshpiter/Q-music.git', :tag => "v#{s.version}" }
  s.platform = :ios, '15.0'
  s.source_files = '**/*.{h,m,mm,swift}'
  s.swift_version = '5.0'
  s.frameworks = 'JavaScriptCore', 'Security', 'AVFoundation', 'MediaPlayer', 'UniformTypeIdentifiers', 'WebKit', 'ShazamKit', 'CoreText'
  s.dependency 'React-Core'
end
